using System;
using System.Collections.Generic;
using System.IO;
using System.Net.Http;
using System.Text;
using System.Web.Script.Serialization;
using BilibiliDM_PluginFramework;
using Microsoft.VisualBasic;

// 弹幕姬插件：把收到的弹幕原样转给同一台电脑上的 fish-live。
// 只用 C# 5 的写法，Windows 自带的 csc.exe 就能编译，见 build.cmd。
namespace FishLive
{
    public class FishLivePlugin : DMPlugin
    {
        private static readonly HttpClient Http = new HttpClient(new HttpClientHandler { UseProxy = false }) { Timeout = TimeSpan.FromSeconds(3) };

        private readonly string file = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), "弹幕姬", "fish-live.txt");
        private string address;
        private bool failing;

        public FishLivePlugin()
        {
            PluginName = "大肥鱼直播";
            PluginAuth = "mochi-fish";
            PluginCont = "https://github.com/mochi-fish/fish-sessionless";
            PluginVer = "0.1.0";
            PluginDesc = "把弹幕转给本机的 fish-live。点「管理」填转发地址。";
            ReceivedDanmaku += OnDanmaku;
            Connected += (s, e) => Room(e.roomid);
            Disconnected += (s, e) => Room(0);
        }

        public override void Inited()
        {
            try { if (File.Exists(file)) address = Check(File.ReadAllText(file)); } catch (Exception) { }
            if (address != null) Start();
        }

        public override void Start()
        {
            base.Start();
            if (address == null) Log("还没填转发地址，点「管理」填。");
            else Room(RoomId ?? 0);
        }

        public override void Admin()
        {
            var input = Interaction.InputBox("把直播控制台「B 站弹幕」里的转发地址贴到这里：", PluginName, address ?? "");
            if (input == "") return;
            var next = Check(input);
            if (next == null) { Log("地址不对：要控制台里那个 http://127.0.0.1 开头的网址。"); return; }
            address = next;
            try { File.WriteAllText(file, address); } catch (Exception) { Log("地址没存下来，下次要重填。"); }
            failing = false;
            if (Status) Room(RoomId ?? 0); else Start();
        }

        // 只往本机转
        private static string Check(string text)
        {
            Uri uri;
            return Uri.TryCreate(text.Trim(), UriKind.Absolute, out uri) && uri.Scheme == "http" && uri.IsLoopback ? uri.AbsoluteUri : null;
        }

        private void OnDanmaku(object sender, ReceivedDanmakuArgs e)
        {
            var m = e.Danmaku;
            if (m.RawData != null && m.RawData.Contains("LIVE_OPEN_PLATFORM_")) Send(m.RawData);
            // 「测试」按钮，或者用房间号连的时候，没有开放平台的原文，只转普通弹幕
            else if (m.MsgType == MsgTypeEnum.Comment) Send("LIVE_OPEN_PLATFORM_DM", new Dictionary<string, object> { { "uname", m.UserName }, { "msg", m.CommentText } });
        }

        private void Room(int id)
        {
            Send("FISH_LIVE_ROOM", new Dictionary<string, object> { { "room", id } });
        }

        private void Send(string cmd, Dictionary<string, object> data)
        {
            Send(new JavaScriptSerializer().Serialize(new Dictionary<string, object> { { "cmd", cmd }, { "data", data } }));
        }

        // 这里抛出去弹幕姬会弹窗，直播时不能弹，所以只在日志里记一次
        private async void Send(string body)
        {
            var to = address;
            if (to == null || !Status) return;
            try
            {
                using (var res = await Http.PostAsync(to, new StringContent(body, Encoding.UTF8, "application/json")).ConfigureAwait(false)) res.EnsureSuccessStatusCode();
                if (failing) Log("又连上大肥鱼了。");
                failing = false;
            }
            catch (Exception)
            {
                if (!failing) Log("转不过去：看看彩排版开着没有，转发地址对不对。");
                failing = true;
            }
        }
    }
}
