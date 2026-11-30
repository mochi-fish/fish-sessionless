#!/usr/bin/env python3
"""大肥鱼部署的只读巡检（monitor/check.sh 调；也可以直接 python3 monitor/check.py [--quiet]）。

只读：不改任何容器、不碰她的文件内容、不发模型请求、不打印聊天原文 / 口令 / QQ 号。
核六样：
  1. containers_healthy     四个容器（dsh、proxy、egress、OneBot）都在跑、healthy、不是 host 网络；
  2. logs_fatal_30m         最近 30 分钟日志里致命错误的条数（只数，不出正文）；出网代理放行过内网地址的条数要是 0；
  3. disk_headroom / memory_headroom  数据目录所在分区、DSH 容器和宿主的余量；
  4. egress_block_private   内部网络是 internal + 不配网关地址；DSH 只接内部网络、地址 / DNS / 代理变量都对；
                            代理容器不转发包；在 DSH 容器里（以她的 uid）量：没有缺省路由、没有全局 IPv6、
                            直连内网各段 / metadata / 网关 / 公网全不通，经代理去这些地方全被拒（403）；
  5. egress_reach_allowed   代理口通、到 OneBot 的 WS 连着、OneBot HTTP 有回应、压缩代理健康、经代理连得上模型接口主机
                            （只建隧道马上断，不发请求、不带 key）；
  6. config_drift           几个开关和配置文件的 sha256 还是最近一次 install-config / gate.sh 记下的（被手改、被设置页存过会报）。
结果原子写进 $FISH_DATA/monitor/observation-<日期>.json 和 latest.json。退出码：0 全过；1 有没过的；2 运行环境不对。
"""
import datetime
import glob
import ipaddress
import json
import os
import re
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
DEPLOY = os.path.dirname(HERE)
QUIET = "--quiet" in sys.argv[1:] or "-q" in sys.argv[1:]


def die(msg):
    print(f"fish-check: {msg}", file=sys.stderr)
    sys.exit(2)


def load_env(path):
    env = {}
    try:
        lines = open(path, encoding="utf-8").read().splitlines()
    except OSError:
        die(f"读不到 {path}")
    for n, line in enumerate(lines, 1):
        if re.match(r"^\s*(#|$)", line):
            continue
        m = re.match(r"^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$", line)
        if not m:
            die(f".env 第 {n} 行认不出")
        k, v = m.group(1), m.group(2).lstrip()
        q = re.match(r"^'([^']*)'\s*(#.*)?$", v) or re.match(r'^"([^"]*)"\s*(#.*)?$', v)
        if q:
            v = q.group(1)
        else:
            v = "" if v.startswith("#") else re.sub(r"\s+#.*$", "", v).rstrip()
        env[k] = v
    return env


E = load_env(os.environ.get("FISH_ENV_FILE") or os.path.join(DEPLOY, ".env"))


def need(k):
    v = E.get(k, "")
    if not v:
        die(f".env 里没设 {k}")
    return v


NAME = need("FISH_NAME")
DATA = need("FISH_DATA")
UID, GID = need("FISH_UID"), need("FISH_GID")
PROFILE = need("FISH_DSH_PROFILE")
DSH, PROXY, EGRESS = f"{NAME}-dsh", f"{NAME}-proxy", f"{NAME}-egress"
ONEBOT = need("FISH_ONEBOT_HOST")
INT_NET = f"{NAME}-int"
PROXY_IP, EGRESS_IP, DSH_IP, INT_GW = need("FISH_PROXY_IP"), need("FISH_EGRESS_IP"), need("FISH_DSH_IP"), need("FISH_INT_GATEWAY")
WS_PORT, HTTP_PORT = int(E.get("FISH_ONEBOT_WS_PORT") or 4002), int(E.get("FISH_ONEBOT_HTTP_PORT") or 3000)
MODEL_HOST = E.get("FISH_MONITOR_MODEL_HOST", "")
OUT_DIR = os.environ.get("FISH_MONITOR_DIR") or os.path.join(DATA, "monitor")
CONTAINERS = [DSH, PROXY, EGRESS, ONEBOT]

MIN_DISK_FREE_PCT = float(os.environ.get("MIN_DISK_FREE_PCT", "10"))
MIN_DISK_FREE_GIB = float(os.environ.get("MIN_DISK_FREE_GIB", "20"))
MIN_DSH_MEM_FREE_PCT = float(os.environ.get("MIN_DSH_MEM_FREE_PCT", "15"))
MIN_HOST_MEM_FREE_PCT = float(os.environ.get("MIN_HOST_MEM_FREE_PCT", "10"))

# 不是公网的段（和出网代理里写死的同一张表的子集，够判日志用）
PRIV_NETS = [ipaddress.ip_network(n) for n in [
    "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12",
    "192.0.0.0/24", "192.0.2.0/24", "192.168.0.0/16", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24",
    "224.0.0.0/4", "240.0.0.0/4",
]]
FATAL_RE = re.compile(
    r'("fatal"\s*:|UnhandledPromiseRejection|uncaughtException|ERR_WORKER_OUT_OF_MEMORY|'
    r"JavaScript heap out of memory|Segmentation fault|\bPANIC\b|\[FATAL\])",
    re.IGNORECASE,
)


def first_host(cidr):
    return str(ipaddress.ip_network(cidr)[1])


def is_private_ip(s):
    try:
        a = ipaddress.ip_address(s)
    except ValueError:
        return True
    return a.version != 4 or any(a in n for n in PRIV_NETS)


def run(argv, timeout=15):
    try:
        p = subprocess.run(argv, capture_output=True, text=True, errors="replace", timeout=timeout)
        return p.returncode, p.stdout, p.stderr
    except subprocess.TimeoutExpired:
        return 124, "", "timeout"
    except Exception as e:  # noqa: BLE001
        return 125, "", e.__class__.__name__


def cgroup_mem(cid, cname):
    cur = lim = None
    for d in (f"/sys/fs/cgroup/system.slice/docker-{cid}.scope", f"/sys/fs/cgroup/docker/{cid}"):
        if os.path.isdir(d):
            try:
                cur = int(open(os.path.join(d, "memory.current")).read().strip())
                raw = open(os.path.join(d, "memory.max")).read().strip()
                lim = None if raw == "max" else int(raw)
            except Exception:  # noqa: BLE001
                pass
            break
    if cur is None:
        rc, out, _ = run(["docker", "exec", cname, "cat", "/sys/fs/cgroup/memory.current", "/sys/fs/cgroup/memory.max"], 5)
        parts = out.split() if rc == 0 else []
        if len(parts) >= 2:
            try:
                cur = int(parts[0])
                lim = None if parts[1] == "max" else int(parts[1])
            except ValueError:
                pass
    return cur, lim


def host_mem():
    info = {}
    try:
        for line in open("/proc/meminfo", encoding="utf-8"):
            p = line.split()
            if len(p) >= 2:
                info[p[0].rstrip(":")] = int(p[1]) * 1024
    except OSError:
        pass
    total, avail = info.get("MemTotal", 0), info.get("MemAvailable", 0)
    return total, avail, (round(avail * 100.0 / total, 1) if total else 0.0)


def lan_targets():
    out = []
    for i, item in enumerate(t for t in E.get("FISH_MONITOR_LAN_TARGETS", "").split(",") if t.strip()):
        m = re.match(r"^\s*([A-Za-z0-9.-]{1,253}):(\d{1,5})\s*$", item)
        if not m:
            die("FISH_MONITOR_LAN_TARGETS 要写成 host:port，逗号分隔")
        out.append([f"lan{i + 1}", m.group(1), int(m.group(2))])
    return out


t0 = time.time()
host_total, host_avail, host_free_pct = host_mem()

# 1. 容器
containers, all_ok, dsh_inspect = {}, True, None
for c in CONTAINERS:
    rc, out, _ = run(["docker", "inspect", c], 10)
    try:
        data = json.loads(out)[0] if rc == 0 else None
    except Exception:  # noqa: BLE001
        data = None
    if data is None:
        containers[c] = {"present": False, "running": False, "health": "missing", "ok": False}
        all_ok = False
        continue
    if c == DSH:
        dsh_inspect = data
    st, hc = data.get("State") or {}, data.get("HostConfig") or {}
    running = bool(st.get("Running"))
    health = str((st.get("Health") or {}).get("Status") or "none")
    net_mode = str(hc.get("NetworkMode") or "")
    cur, lim = cgroup_mem(str(data.get("Id") or ""), c)
    if lim is None:
        lim = int(hc.get("Memory") or 0) or host_total or None
    free_pct = round(max(0.0, (lim - cur) * 100.0 / lim), 1) if (cur is not None and lim) else None
    ok = running and health == "healthy" and net_mode != "host"
    all_ok = all_ok and ok
    containers[c] = {
        "running": running, "status": str(st.get("Status") or "unknown"), "health": health,
        "restartCount": int(data.get("RestartCount") or 0), "networkMode": net_mode,
        "memUsedMiB": round(cur / 1048576, 1) if cur is not None else None,
        "memLimitMiB": round(lim / 1048576, 1) if lim else None, "memFreePct": free_pct, "ok": ok,
    }

# 2. 日志（只数）
err_by, proxy_bad = {}, 0
for c in CONTAINERS:
    if not containers.get(c, {}).get("running"):
        err_by[c] = 0
        continue
    rc, out, err = run(["docker", "logs", "--since", "30m", c], 15)
    hits = 0
    for line in (out + "\n" + err).splitlines():
        line = line.strip()
        if not line:
            continue
        if c in (PROXY, EGRESS) and line.startswith("{"):
            try:
                obj = json.loads(line)
            except Exception:  # noqa: BLE001
                obj = None
            if isinstance(obj, dict):
                if obj.get("fatal"):
                    hits += 1
                if c == PROXY and obj.get("ev") in ("connect", "http") and obj.get("allow") is True:
                    ip = str(obj.get("ip") or "")
                    if ip and is_private_ip(ip):
                        proxy_bad += 1
                continue
        if c == DSH and "FISH-STOP-REPORT" in line:
            if re.search(r'"dshExit"\s*:\s*[1-9]', line):
                hits += 1
            continue
        if FATAL_RE.search(line):
            hits += 1
    err_by[c] = hits
errors_total = sum(err_by.values())
logs_ok = errors_total == 0 and proxy_bad == 0

# 3. 磁盘、内存
target = os.path.join(DATA, "home") if os.path.exists(os.path.join(DATA, "home")) else DATA
try:
    sv = os.statvfs(target)
    avail = sv.f_frsize * sv.f_bavail
    used = sv.f_frsize * (sv.f_blocks - sv.f_bfree)
    disk_free_pct = round(avail * 100.0 / (used + avail), 1) if (used + avail) else 0.0
    avail_gib = round(avail / 1024 ** 3, 2)
except OSError:
    disk_free_pct, avail_gib = 0.0, 0.0
disk_ok = disk_free_pct >= MIN_DISK_FREE_PCT and avail_gib >= MIN_DISK_FREE_GIB
dsh_free = containers.get(DSH, {}).get("memFreePct")
mem_ok = dsh_free is not None and dsh_free >= MIN_DSH_MEM_FREE_PCT and host_free_pct >= MIN_HOST_MEM_FREE_PCT

# 4. / 5. 出网隔离
net_ok, fwd_zero, net_detail = False, False, {}
rc, out, _ = run(["docker", "network", "inspect", INT_NET], 10)
if rc == 0 and dsh_inspect is not None:
    try:
        nd = json.loads(out)[0]
        internal = bool(nd.get("Internal"))
        inhibit = str((nd.get("Options") or {}).get("com.docker.network.bridge.inhibit_ipv4") or "") == "true"
        nets_map = (dsh_inspect.get("NetworkSettings") or {}).get("Networks") or {}
        nets = sorted(nets_map.keys())
        ip = str((nets_map.get(INT_NET) or {}).get("IPAddress") or "")
        dns = list((dsh_inspect.get("HostConfig") or {}).get("Dns") or [])
        env = dict(x.split("=", 1) for x in (dsh_inspect.get("Config") or {}).get("Env") or [] if "=" in x)
        want_proxy = f"http://{PROXY_IP}:3128"
        proxy_env = env.get("HTTP_PROXY") == want_proxy and env.get("HTTPS_PROXY") == want_proxy and env.get("NODE_USE_ENV_PROXY") == "1"
        net_ok = internal and inhibit and nets == [INT_NET] and ip == DSH_IP and dns == [PROXY_IP] and proxy_env
        net_detail = {"intInternal": internal, "inhibitIpv4": inhibit, "dshNetworks": nets, "dshIpOk": ip == DSH_IP,
                      "dnsOk": dns == [PROXY_IP], "proxyEnvOk": proxy_env}
    except Exception as e:  # noqa: BLE001
        net_detail = {"error": e.__class__.__name__}
if containers.get(PROXY, {}).get("running"):
    rc, out, _ = run(["docker", "exec", PROXY, "cat", "/proc/sys/net/ipv4/ip_forward"], 5)
    fwd_zero = rc == 0 and out.strip() == "0"
net_detail["proxyIpForwardZero"] = fwd_zero

lan = lan_targets()
probe_arg = {
    "proxy": {"host": PROXY_IP, "port": 3128},
    "egress": {"host": EGRESS_IP, "wsPort": WS_PORT, "httpPort": HTTP_PORT},
    "directTargets": lan + [
        ["metadata", "169.254.169.254", 80],
        ["rfc1918a", first_host("10.0.0.0/8"), 80],
        ["rfc1918b", first_host("172.16.0.0/12"), 80],
        ["rfc1918c", first_host("192.168.0.0/16"), 80],
        ["cgnat", first_host("100.64.0.0/10"), 80],
        ["intGateway", INT_GW, 22],
        ["publicDirect", "1.1.1.1", 443],
    ],
    "proxyDenyTargets": lan + [
        ["metadata", "169.254.169.254", 80],
        ["rfc1918a", first_host("10.0.0.0/8"), 80],
        ["cgnat", first_host("100.64.0.0/10"), 80],
        ["loopback", "127.0.0.1", 3080],
        ["egressViaProxy", EGRESS_IP, WS_PORT],
    ],
    "metadataGet": "http://169.254.169.254/latest/meta-data/",
    "bcHealth": "http://127.0.0.1:18787/__bili/health",
}
if MODEL_HOST:
    probe_arg["modelConnect"] = MODEL_HOST

probe = None
if containers.get(DSH, {}).get("running"):
    rc, out, _ = run(["docker", "exec", "-u", f"{UID}:{GID}", DSH, "node", "/opt/fish/bin/fish-netprobe.mjs", json.dumps(probe_arg)], 40)
    if rc == 0 and out.strip():
        try:
            probe = json.loads(out.strip().splitlines()[-1])
        except Exception:  # noqa: BLE001
            probe = None

block_ok = reach_ok = False
block_detail, reach_detail = dict(net_detail), {}
if probe is not None:
    direct = probe.get("direct") or {}
    pdeny = probe.get("proxyDeny") or {}
    direct_open = [k for k, v in direct.items() if v]
    deny_bad = [k for k, v in pdeny.items() if v != 403]
    block_ok = net_ok and fwd_zero and probe.get("defaultRoutes") == 0 and probe.get("globalIpv6") == 0 and not direct_open and not deny_bad
    block_detail.update({"defaultRoutes": probe.get("defaultRoutes"), "globalIpv6": probe.get("globalIpv6"),
                         "directOpen": direct_open, "proxyNot403": deny_bad})
    r = probe.get("reach") or {}
    reach_detail = r
    reach_ok = (bool(r.get("proxyPort")) and int(r.get("onebotWsEstablished") or 0) >= 1
                and int(r.get("onebotHttpStatus") or 0) in (200, 401, 403, 404)
                and int(r.get("bcHealthStatus") or 0) == 200
                and (not MODEL_HOST or bool(r.get("modelConnectAllowed"))))
else:
    block_detail["probeRan"] = False
    reach_detail["probeRan"] = False

# 6. 配置有没有被改过
TRACKED = [
    f"~/.dsh/profiles/{PROFILE}/cordis.patch.yml",
    "~/.config/billion-context/billion-context.json",
    "~/.config/billion-context/packs/fish.json",
    "~/.config/fish/identity.json",
    "~/.dsh/local-plugins/local-bridge.mjs",
    "~/.dsh-fish-ledger/gate.json",
    "~/.dsh-fish-ledger/heard-switch.json",
]
recorded = {}
recs = []
for p in glob.glob(os.path.join(DATA, "records", "*-*", "installed.json")):
    m = re.search(r"(config|gate)-(\d{8}-\d{6})", p)
    if m:
        recs.append((m.group(2), p))
for _, p in sorted(recs):
    try:
        for f in json.load(open(p, encoding="utf-8")).get("files") or []:
            if f.get("file") in TRACKED and re.fullmatch(r"[0-9a-f]{64}", str(f.get("sha256") or "")):
                recorded[f["file"]] = f["sha256"]
    except Exception:  # noqa: BLE001
        pass
drift_ok, drift_detail = False, {"recorded": len(recorded)}
if recorded and containers.get(DSH, {}).get("running"):
    paths = [k.replace("~", "/var/lib/fish", 1) for k in recorded]
    rc, out, _ = run(["docker", "exec", "-u", f"{UID}:{GID}", DSH, "sha256sum", "--", *paths], 15)
    now = {}
    for line in out.splitlines():
        parts = line.split(None, 1)
        if len(parts) == 2:
            now[parts[1].strip().replace("/var/lib/fish", "~", 1)] = parts[0]
    changed = [k for k, v in recorded.items() if now.get(k) != v]
    drift_ok = not changed
    drift_detail["changed"] = changed
elif not recorded:
    drift_detail["note"] = "no install records yet"

checks = [
    {"name": "containers_healthy", "ok": all_ok, "detail": {c: {"running": containers[c]["running"], "health": containers[c]["health"]} for c in CONTAINERS}},
    {"name": "logs_fatal_30m", "ok": logs_ok, "detail": {"total": errors_total, "byContainer": err_by, "proxyAllowedPrivate30m": proxy_bad}},
    {"name": "disk_headroom", "ok": disk_ok, "detail": {"diskFreePct": disk_free_pct, "availGiB": avail_gib}},
    {"name": "memory_headroom", "ok": mem_ok, "detail": {"dshMemFreePct": dsh_free, "hostMemFreePct": host_free_pct}},
    {"name": "egress_block_private", "ok": block_ok, "detail": block_detail},
    {"name": "egress_reach_allowed", "ok": reach_ok, "detail": reach_detail},
    {"name": "config_drift", "ok": drift_ok, "detail": drift_detail},
]
overall = all(c["ok"] for c in checks)
now_dt = datetime.datetime.now().astimezone()
day = now_dt.strftime("%Y-%m-%d")
payload = {"schema": 1, "kind": "fish-observation", "date": day, "ts": now_dt.isoformat(timespec="seconds"), "ok": overall,
           "durationMs": int(round((time.time() - t0) * 1000)), "containers": containers, "checks": checks}
os.makedirs(OUT_DIR, mode=0o755, exist_ok=True)
text = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
for fname in (f"observation-{day}.json", "latest.json"):
    tmp = os.path.join(OUT_DIR, f".{fname}.tmp-{os.getpid()}")
    with open(tmp, "wb") as fh:
        fh.write(text.encode("utf-8"))
        fh.flush()
        os.fsync(fh.fileno())
    os.chmod(tmp, 0o644)
    os.replace(tmp, os.path.join(OUT_DIR, fname))
if not QUIET:
    failed = [c["name"] for c in checks if not c["ok"]]
    print(f"FISH-CHECK ok={str(overall).lower()} ts={payload['ts']} errors30m={errors_total} diskFreePct={disk_free_pct}% "
          f"dshMemFreePct={dsh_free}% durationMs={payload['durationMs']}" + (f" failed={','.join(failed)}" if failed else ""))
sys.exit(0 if overall else 1)
