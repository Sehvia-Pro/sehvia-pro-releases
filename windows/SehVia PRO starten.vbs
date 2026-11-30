Option Explicit
Dim shell, files, folder, serverScript, message, selfTest
Set shell = CreateObject("WScript.Shell")
Set files = CreateObject("Scripting.FileSystemObject")
folder = files.GetParentFolderName(WScript.ScriptFullName)
selfTest = False
If WScript.Arguments.Count > 0 Then
  If WScript.Arguments(0) <> "--self-test" Then WScript.Quit 2
  selfTest = True
End If
message = "Bitte entpacken Sie zuerst die ZIP-Datei vollständig (Rechtsklick auf die ZIP-Datei -> Alle extrahieren...)" & vbCrLf & "und starten Sie SehVia PRO danach aus dem entpackten Ordner."
If InStr(1, folder, "\Temp\", vbTextCompare) > 0 Or Not files.FileExists(folder & "\app\index.html") Then
  If selfTest Then WScript.Echo message Else MsgBox message, vbExclamation, "SehVia PRO"
  WScript.Quit 1
End If
serverScript = folder & "\app\SehVia-Desktop-Starten.ps1"
If Not files.FileExists(serverScript) Then
  If selfTest Then WScript.Echo message Else MsgBox message, vbExclamation, "SehVia PRO"
  WScript.Quit 1
End If
If selfTest Then
  WScript.Echo "SehVia-Starter bereit."
  WScript.Quit 0
End If
shell.Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File " & Chr(34) & serverScript & Chr(34), 0, False
