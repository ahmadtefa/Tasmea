' Opens tasmee in its own app window (no address bar) using Edge, or Chrome as a fallback.
Option Explicit
Dim sh, fso, url, cands, c, p
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
url = "https://khaledabdelsame84-create.github.io/Tasmea/"
cands = Array( _
  "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe", _
  "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe", _
  "%LocalAppData%\Microsoft\Edge\Application\msedge.exe", _
  "%ProgramFiles%\Google\Chrome\Application\chrome.exe", _
  "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe", _
  "%LocalAppData%\Google\Chrome\Application\chrome.exe")
For Each c In cands
  p = sh.ExpandEnvironmentStrings(c)
  If fso.FileExists(p) Then
    sh.Run """" & p & """ --app=" & url, 1, False
    WScript.Quit 0
  End If
Next
MsgBox "لازم Microsoft Edge أو Google Chrome يكون منصّب على الجهاز عشان البرنامج يشتغل.", 16, "تسميع"
