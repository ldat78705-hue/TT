Set oWS = CreateObject("WScript.Shell")
sLinkFile = oWS.SpecialFolders("Startup") & "\SLL-Silent.lnk"
Set fso = CreateObject("Scripting.FileSystemObject")
If fso.FileExists(sLinkFile) Then
    fso.DeleteFile sLinkFile, True
End If
