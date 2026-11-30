using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Text;
using System.Windows.Forms;

internal static class SehViaInstaller
{
    private const string Version = "__SEHVIA_VERSION__";

    [STAThread]
    private static int Main(string[] args)
    {
        string testTarget = null;
        foreach (string argument in args)
            if (argument.StartsWith("--test-install=", StringComparison.OrdinalIgnoreCase)) testTarget = argument.Substring(15).Trim('"');
        bool testMode = !String.IsNullOrWhiteSpace(testTarget);
        string target = testMode ? Path.GetFullPath(testTarget) : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "SehVia");
        try
        {
            if (!testMode && Directory.Exists(target))
            {
                var answer = MessageBox.Show(
                    "SehVia ist bereits installiert. Die Programmdateien werden auf Version " + Version + " aktualisiert. Nutzdaten und externe Sicherungen bleiben erhalten.",
                    "SehVia aktualisieren", MessageBoxButtons.OKCancel, MessageBoxIcon.Information);
                if (answer != DialogResult.OK) return 2;
            }
            Directory.CreateDirectory(target);
            string temp = Path.Combine(Path.GetTempPath(), "SehVia-Install-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(temp);
            try
            {
                string zip = Path.Combine(temp, "payload.zip");
                using (Stream input = Assembly.GetExecutingAssembly().GetManifestResourceStream("SehViaPayload"))
                using (FileStream output = File.Create(zip)) input.CopyTo(output);
                string extract = Path.Combine(temp, "payload");
                ZipFile.ExtractToDirectory(zip, extract);
                CopyDirectory(extract, target);
            }
            finally { try { Directory.Delete(temp, true); } catch { } }

            if (!testMode)
            {
                CreateShortcut(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "SehVia.lnk"), target);
                string startMenu = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "SehVia");
                Directory.CreateDirectory(startMenu);
                CreateShortcut(Path.Combine(startMenu, "SehVia.lnk"), target);
            }
            File.WriteAllText(Path.Combine(target, "SehVia deinstallieren.cmd"),
                "@echo off\r\n" +
                "echo SehVia-Programmdateien werden entfernt. Nutzdaten und Sicherungen bleiben erhalten.\r\n" +
                "pause\r\n" +
                "del /q \"%USERPROFILE%\\Desktop\\SehVia.lnk\" 2>nul\r\n" +
                "rmdir /s /q \"%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\SehVia\" 2>nul\r\n" +
                "start \"\" cmd /c \"timeout /t 2 /nobreak >nul & rmdir /s /q \\\"%LOCALAPPDATA%\\Programs\\SehVia\\\"\"\r\n",
                Encoding.ASCII);
            if (!testMode)
            {
                MessageBox.Show("SehVia " + Version + " wurde installiert. Vorhandene Nutzdaten wurden nicht verändert.", "SehVia", MessageBoxButtons.OK, MessageBoxIcon.Information);
                Process.Start(Path.Combine(target, "SehVia.exe"));
            }
            return 0;
        }
        catch (Exception ex)
        {
            if (testMode)
            {
                try { Directory.CreateDirectory(target); File.WriteAllText(Path.Combine(target, "install-error.txt"), ex.ToString()); } catch { }
                return 1;
            }
            MessageBox.Show(ex.Message, "SehVia-Installation fehlgeschlagen", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    private static void CopyDirectory(string source, string destination)
    {
        foreach (string directory in Directory.GetDirectories(source, "*", SearchOption.AllDirectories))
            Directory.CreateDirectory(directory.Replace(source, destination));
        foreach (string file in Directory.GetFiles(source, "*", SearchOption.AllDirectories))
            File.Copy(file, file.Replace(source, destination), true);
    }

    private static void CreateShortcut(string shortcutPath, string installDirectory)
    {
        Type shellType = Type.GetTypeFromProgID("WScript.Shell");
        dynamic shell = Activator.CreateInstance(shellType);
        dynamic shortcut = shell.CreateShortcut(shortcutPath);
        shortcut.TargetPath = Path.Combine(installDirectory, "SehVia.exe");
        shortcut.WorkingDirectory = installDirectory;
        shortcut.Description = "SehVia Mobiler Optiker";
        shortcut.Save();
    }
}
