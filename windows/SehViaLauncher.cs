using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;

internal static class SehViaLauncher
{
    private static string Root;

    [STAThread]
    private static int Main(string[] args)
    {
        try
        {
            Root = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "app"));
            if (!File.Exists(Path.Combine(Root, "index.html")))
                throw new FileNotFoundException("Die SehVia-Programmdateien wurden nicht gefunden.");

            int port = ReservePort();
            string prefix = "http://127.0.0.1:" + port + "/";
            using (var listener = new HttpListener())
            {
                listener.Prefixes.Add(prefix);
                listener.Start();
                var stop = new CancellationTokenSource();
                var server = new Thread(() => Serve(listener, stop.Token)) { IsBackground = true };
                server.Start();

                bool selfTest = Environment.CommandLine.IndexOf("--self-test", StringComparison.OrdinalIgnoreCase) >= 0;
                if (selfTest)
                {
                    using (var client = new WebClient())
                    {
                        string page = client.DownloadString(prefix + "index.html");
                        if (!page.Contains("SehVia")) throw new InvalidDataException("Der lokale SehVia-Starttest ist fehlgeschlagen.");
                    }
                    stop.Cancel();
                    listener.Stop();
                    return 0;
                }

                string browser = FindBrowser();
                string profile = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "SehVia", "BrowserProfile");
                Directory.CreateDirectory(profile);
                var process = Process.Start(new ProcessStartInfo
                {
                    FileName = browser,
                    Arguments = "--app=\"" + prefix + "index.html\" --user-data-dir=\"" + profile + "\" --no-first-run",
                    UseShellExecute = false
                });
                if (process == null) throw new InvalidOperationException("Der Browser konnte nicht gestartet werden.");
                process.WaitForExit();
                stop.Cancel();
                listener.Stop();
            }
            return 0;
        }
        catch (Exception ex)
        {
            System.Windows.Forms.MessageBox.Show(
                ex.Message, "SehVia konnte nicht gestartet werden",
                System.Windows.Forms.MessageBoxButtons.OK,
                System.Windows.Forms.MessageBoxIcon.Error);
            return 1;
        }
    }

    private static int ReservePort()
    {
        var socket = new TcpListener(IPAddress.Loopback, 0);
        socket.Start();
        int port = ((IPEndPoint)socket.LocalEndpoint).Port;
        socket.Stop();
        return port;
    }

    private static void Serve(HttpListener listener, CancellationToken token)
    {
        while (!token.IsCancellationRequested)
        {
            try
            {
                var context = listener.GetContext();
                string relative = Uri.UnescapeDataString(context.Request.Url.AbsolutePath.TrimStart('/'));
                if (String.IsNullOrWhiteSpace(relative)) relative = "index.html";
                string candidate = Path.GetFullPath(Path.Combine(Root, relative.Replace('/', Path.DirectorySeparatorChar)));
                if (!candidate.StartsWith(Root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) || !File.Exists(candidate))
                {
                    context.Response.StatusCode = 404;
                    context.Response.Close();
                    continue;
                }
                byte[] bytes = File.ReadAllBytes(candidate);
                context.Response.ContentType = MimeType(Path.GetExtension(candidate));
                context.Response.ContentLength64 = bytes.Length;
                context.Response.Headers["Cache-Control"] = "no-cache";
                context.Response.OutputStream.Write(bytes, 0, bytes.Length);
                context.Response.Close();
            }
            catch (HttpListenerException) { if (token.IsCancellationRequested) return; }
            catch { }
        }
    }

    private static string FindBrowser()
    {
        string[] candidates = {
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Microsoft", "Edge", "Application", "msedge.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Microsoft", "Edge", "Application", "msedge.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Google", "Chrome", "Application", "chrome.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Google", "Chrome", "Application", "chrome.exe")
        };
        foreach (string candidate in candidates) if (File.Exists(candidate)) return candidate;
        throw new FileNotFoundException("Microsoft Edge oder Google Chrome wird benötigt.");
    }

    private static string MimeType(string extension)
    {
        switch (extension.ToLowerInvariant())
        {
            case ".html": return "text/html; charset=utf-8";
            case ".js": return "text/javascript; charset=utf-8";
            case ".json": case ".webmanifest": return "application/json; charset=utf-8";
            case ".css": return "text/css; charset=utf-8";
            case ".svg": return "image/svg+xml";
            case ".png": return "image/png";
            case ".jpg": case ".jpeg": return "image/jpeg";
            default: return "application/octet-stream";
        }
    }
}
