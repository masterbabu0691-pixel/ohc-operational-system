// Vyora Print for Windows (owner 16-12-2026): prints Vyora check-in slips on a USB thermal printer the moment the UHID
// is made – no print preview, no Chrome switches, no printer driver, no admin rights. Same job as the Android app:
// a tiny web server ONLY on this PC (127.0.0.1:18089); the reception page sends the ESC/POS slip, it goes straight to
// the first USB printer found (Windows "USB Printing Support" device). Runs hidden; one copy at a time.
using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using Microsoft.Win32.SafeHandles;

static class UsbPrinters
{
    static Guid USBPRINT = new Guid("28d78fad-5a12-11d1-ae5b-0000f803a8c2");
    [StructLayout(LayoutKind.Sequential)] struct SP_DEVICE_INTERFACE_DATA { public int cbSize; public Guid g; public int flags; public IntPtr r; }
    [DllImport("setupapi.dll", SetLastError = true)] static extern IntPtr SetupDiGetClassDevs(ref Guid g, IntPtr e, IntPtr h, int f);
    [DllImport("setupapi.dll", SetLastError = true)] static extern bool SetupDiEnumDeviceInterfaces(IntPtr s, IntPtr d, ref Guid g, int i, ref SP_DEVICE_INTERFACE_DATA o);
    [DllImport("setupapi.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool SetupDiGetDeviceInterfaceDetail(IntPtr s, ref SP_DEVICE_INTERFACE_DATA d, IntPtr detail, int size, out int req, IntPtr info);
    [DllImport("setupapi.dll")] static extern bool SetupDiDestroyDeviceInfoList(IntPtr s);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern SafeFileHandle CreateFile(string n, uint a, uint s, IntPtr sec, uint c, uint f, IntPtr t);

    /// <summary>Device paths of the USB printers connected now (present only).</summary>
    public static List<string> Paths()
    {
        var res = new List<string>();
        Guid g = USBPRINT;
        IntPtr set = SetupDiGetClassDevs(ref g, IntPtr.Zero, IntPtr.Zero, 0x12); // PRESENT | DEVICEINTERFACE
        for (int i = 0; ; i++)
        {
            var d = new SP_DEVICE_INTERFACE_DATA(); d.cbSize = Marshal.SizeOf(d);
            if (!SetupDiEnumDeviceInterfaces(set, IntPtr.Zero, ref g, i, ref d)) break;
            int req; SetupDiGetDeviceInterfaceDetail(set, ref d, IntPtr.Zero, 0, out req, IntPtr.Zero);
            IntPtr buf = Marshal.AllocHGlobal(req);
            Marshal.WriteInt32(buf, IntPtr.Size == 8 ? 8 : 6);
            if (SetupDiGetDeviceInterfaceDetail(set, ref d, buf, req, out req, IntPtr.Zero)) res.Add(Marshal.PtrToStringUni(new IntPtr(buf.ToInt64() + 4)));
            Marshal.FreeHGlobal(buf);
        }
        SetupDiDestroyDeviceInfoList(set);
        return res;
    }

    static readonly object Lock = new object();

    public static void Print(byte[] data)
    {
        lock (Lock)
        {
            var paths = Paths();
            if (paths.Count == 0) throw new Exception("No USB printer found - is the printer connected and switched on?");
            Exception last = null;
            foreach (var p in paths)
            {
                try
                {
                    using (var h = CreateFile(p, 0x40000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero))
                    {
                        if (h.IsInvalid) throw new Exception("Printer busy or not ready (error " + Marshal.GetLastWin32Error() + ").");
                        using (var fs = new FileStream(h, FileAccess.Write)) { fs.Write(data, 0, data.Length); fs.Flush(); }
                    }
                    return;
                }
                catch (Exception e) { last = e; }
            }
            throw last;
        }
    }
}

static class Program
{
    const int PORT = 18089;
    const int MAX_BODY = 1024 * 1024;

    static void Main(string[] args)
    {
        bool fresh;
        using (var m = new Mutex(true, "VyoraPrintWindows", out fresh))
        {
            if (!fresh) return; // already running
            if (args.Length > 0 && args[0] == "--test")
            {
                UsbPrinters.Print(Encoding.ASCII.GetBytes("\x1b@\x1b" + "a\x01\x1b" + "E\x01VYORA PRINT\x1b" + "E\x00\nPC test print OK\n\n\n\x1dVB\x00"));
                return;
            }
            var server = new TcpListener(IPAddress.Loopback, PORT);
            server.Start();
            while (true)
            {
                var c = server.AcceptTcpClient();
                ThreadPool.QueueUserWorkItem(_ => Handle(c));
            }
        }
    }

    /// <summary>Only Vyora pages may print: the live site, its previews, and the camp laptop / local network.</summary>
    static bool AllowedOrigin(string origin)
    {
        if (origin == null) return true;
        Uri u;
        if (!Uri.TryCreate(origin, UriKind.Absolute, out u)) return false;
        string h = u.Host.ToLowerInvariant();
        if (h == "ohc-operational-system.vercel.app") return true;
        if (h.StartsWith("ohc-operational-system") && h.EndsWith(".vercel.app")) return true;
        if (h == "localhost" || h.StartsWith("127.") || h.StartsWith("10.") || h.StartsWith("192.168.")) return true;
        if (h.StartsWith("172."))
        {
            var p = h.Split('.'); int second;
            return p.Length > 1 && int.TryParse(p[1], out second) && second >= 16 && second <= 31;
        }
        return false;
    }

    static string ReadLine(Stream s)
    {
        var b = new MemoryStream(); int ch;
        while ((ch = s.ReadByte()) != -1)
        {
            if (ch == '\n') break;
            if (ch != '\r') b.WriteByte((byte)ch);
            if (b.Length > 8192) throw new Exception("line too long");
        }
        return Encoding.ASCII.GetString(b.ToArray());
    }

    static void Handle(TcpClient c)
    {
        try
        {
            using (c)
            {
                c.ReceiveTimeout = 15000;
                var s = c.GetStream();
                var request = ReadLine(s).Split(' ');
                if (request.Length < 2) return;
                string method = request[0].ToUpperInvariant(), path = request[1];
                var headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                for (string line = ReadLine(s); line.Length > 0; line = ReadLine(s))
                {
                    int i = line.IndexOf(':');
                    if (i > 0) headers[line.Substring(0, i).Trim()] = line.Substring(i + 1).Trim();
                }
                string origin; headers.TryGetValue("origin", out origin);
                if (!AllowedOrigin(origin)) { Reply(s, 403, "Forbidden", null, "This site may not print here."); return; }
                if (method == "OPTIONS") { Reply(s, 204, "No Content", origin, null); return; }
                if (method == "GET" && path.StartsWith("/status"))
                {
                    Reply(s, 200, "OK", origin, "{\"ok\":true,\"printer\":" + (UsbPrinters.Paths().Count > 0 ? "\"USB printer\"" : "null") + "}");
                    return;
                }
                if (method == "POST" && path.StartsWith("/print"))
                {
                    string cl; headers.TryGetValue("content-length", out cl);
                    int len; int.TryParse(cl ?? "0", out len);
                    if (len <= 0 || len > MAX_BODY) { Reply(s, 400, "Bad Request", origin, "No slip received."); return; }
                    var body = new byte[len]; int got = 0;
                    while (got < len) { int r = s.Read(body, got, len - got); if (r <= 0) break; got += r; }
                    if (got < len) return;
                    try { UsbPrinters.Print(body); Reply(s, 200, "OK", origin, "printed"); }
                    catch (Exception e) { Reply(s, 503, "Service Unavailable", origin, e.Message); }
                    return;
                }
                Reply(s, 404, "Not Found", origin, "Not found.");
            }
        }
        catch { }
    }

    static void Reply(Stream s, int code, string text, string origin, string body)
    {
        byte[] b = body == null ? new byte[0] : Encoding.UTF8.GetBytes(body);
        var h = new StringBuilder("HTTP/1.1 " + code + " " + text + "\r\n");
        if (origin != null)
        {
            h.Append("Access-Control-Allow-Origin: ").Append(origin).Append("\r\n");
            h.Append("Vary: Origin\r\n");
            h.Append("Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n");
            h.Append("Access-Control-Allow-Headers: Content-Type\r\n");
            h.Append("Access-Control-Allow-Private-Network: true\r\n");
            h.Append("Access-Control-Max-Age: 600\r\n");
        }
        h.Append("Content-Type: text/plain; charset=utf-8\r\n");
        h.Append("Content-Length: ").Append(b.Length).Append("\r\n");
        h.Append("Connection: close\r\n\r\n");
        var hb = Encoding.ASCII.GetBytes(h.ToString());
        s.Write(hb, 0, hb.Length); s.Write(b, 0, b.Length); s.Flush();
    }
}
