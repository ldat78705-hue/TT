Set fso = CreateObject("Scripting.FileSystemObject")
strDir = fso.GetParentFolderName(WScript.ScriptFullName)
Set oWS = CreateObject("WScript.Shell")
sLinkFile = oWS.SpecialFolders("Startup") & "\SLL-Silent.lnk"
Set oLink = oWS.CreateShortcut(sLinkFile)
oLink.TargetPath = strDir & "\SLL-Silent.vbs"
oLink.WorkingDirectory = strDir
oLink.Description = "Tu dong chay SLL ngam khi bat may"
oLink.Save
