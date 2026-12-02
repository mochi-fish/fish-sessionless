# 大肥鱼的 DSH 运行镜像。三个容器共用它：fish-dsh（DSH 本体）、fish-egress（固定 TCP 转发）、fish-proxy（出网代理 + DNS）。
# 镜像里没有任何口令、token、key；她的数据全在绑定挂载的家目录里。
# 构建：bin/build-image.sh（读 .env 里的 FISH_IMAGE、FISH_UID、FISH_GID、FISH_DSH_VERSION、FISH_PNPM_VERSION）。
#
# 基础镜像按摘要钉住。换版本时一起改 tag 和摘要（docker buildx imagetools inspect node:<tag> 查摘要）。
FROM node:24.22.3-trixie-slim@sha256:4d00acb4bcc42c454c4eb801526f7ad7f772ea3bd4fd168c5cc2e384abcbb9d4

ARG DSH_VERSION=0.2.3-alpha.2
ARG PNPM_VERSION=11.28.5
# 跑她的用户。宿主上别的服务常占着 1000，这里缺省用 1500；改的话 .env 里的 FISH_UID / FISH_GID 一起改。
ARG FISH_UID=1500
ARG FISH_GID=1500

ENV DEBIAN_FRONTEND=noninteractive
# 字体：dsh-onebot 把长文字转成图片时要用中文和 emoji 字体。
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      bash git ca-certificates tini tzdata \
      fonts-noto-cjk fonts-noto-color-emoji fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/*

# DSH 只从 npm 装、版本钉死；pnpm 给 `dsh plugin` 用（它找 PATH 上的 pnpm）。
# 安装脚本只放 DSH 仓库自己放行的那几个（node-pty、koffi、dsh-subprocess-local）。装完核原生模块载得起来。
RUN npm i -g --no-fund --no-audit --no-update-notifier \
      --allow-scripts=node-pty,koffi,@deepseek-ai/dsh-subprocess-local \
      "pnpm@${PNPM_VERSION}" "@deepseek-ai/dsh@${DSH_VERSION}" \
 && npm cache clean --force \
 && test "$(node -p 'require("/usr/local/lib/node_modules/@deepseek-ai/dsh/package.json").version')" = "${DSH_VERSION}" \
 && test "$(pnpm --version)" = "${PNPM_VERSION}" \
 && dsh --version \
 && cd /usr/local/lib/node_modules/@deepseek-ai/dsh \
 && node -e "require('node-pty'); require('koffi'); console.log('native ok')"

RUN groupadd -g "${FISH_GID}" fish \
 && useradd -u "${FISH_UID}" -g "${FISH_GID}" -d /var/lib/fish -M -s /bin/bash fish \
 && install -d -o "${FISH_UID}" -g "${FISH_GID}" -m 0700 /var/lib/fish /var/lib/fish/workspace

COPY --chmod=0755 bin/ /opt/fish/bin/

# 构建记录：装进去的 deb、npm 全局树、各版本、脚本的 sha256（build-image.sh 拷出来存档）。
RUN mkdir -p /opt/fish/build \
 && dpkg-query -W -f '${Package} ${Version}\n' | sort > /opt/fish/build/dpkg.txt \
 && (npm ls -g --all --json > /opt/fish/build/npm-global.json 2>/dev/null || true) \
 && node --version > /opt/fish/build/node.txt \
 && pnpm --version > /opt/fish/build/pnpm.txt \
 && dsh --version > /opt/fish/build/dsh.txt \
 && (cd /opt/fish/bin && sha256sum -- * > /opt/fish/build/bin.sha256)

ENV HOME=/var/lib/fish \
    LANG=C.UTF-8 \
    TZ=UTC \
    DSH_TELEMETRY_MODE=DISABLED \
    NPM_CONFIG_UPDATE_NOTIFIER=false \
    FISH_UID=${FISH_UID} \
    FISH_GID=${FISH_GID}

USER ${FISH_UID}:${FISH_GID}
WORKDIR /var/lib/fish/workspace
ENTRYPOINT ["/opt/fish/bin/fish-entry.sh"]
