"""Patch the generated AndroidManifest.xml: mic permission, speech service
visibility (Android 11+), app label."""
import re
from pathlib import Path

p = "android/app/src/main/AndroidManifest.xml"
s = open(p, encoding="utf-8").read()

perms = (
    '    <uses-permission android:name="android.permission.RECORD_AUDIO"/>\n'
    '    <uses-permission android:name="android.permission.INTERNET"/>\n'
    '    <uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS"/>\n'
    '    <uses-permission android:name="android.permission.WAKE_LOCK"/>\n'
    '    <uses-permission android:name="android.permission.BLUETOOTH"/>\n'
    '    <uses-permission android:name="android.permission.BLUETOOTH_CONNECT"/>\n'
)
if "RECORD_AUDIO" not in s:
    s = s.replace("<application", perms + "    <application", 1)

q = ('<intent>\n            <action android:name="android.speech.RecognitionService"/>\n'
     '        </intent>\n        ')
if "android.speech.RecognitionService" not in s:
    if "<queries>" in s:
        s = s.replace("<queries>", "<queries>\n        " + q, 1)
    else:
        s = s.replace("</manifest>", "    <queries>\n        " + q + "</queries>\n</manifest>")

s = re.sub(r'android:label="[^"]*"', 'android:label="تسميع"', s, count=1)
# Only the bundled loopback site uses HTTP. Remote requests still require HTTPS.
if 'android:networkSecurityConfig=' not in s:
    s = s.replace('<application', '<application android:networkSecurityConfig="@xml/tasmea_network_security"', 1)
Path(p).write_text(s, encoding="utf-8")
config = Path(p).parent / "res/xml/tasmea_network_security.xml"
config.parent.mkdir(parents=True, exist_ok=True)
config.write_text(
    '<?xml version="1.0" encoding="utf-8"?>\n'
    '<network-security-config>\n'
    '    <base-config cleartextTrafficPermitted="false" />\n'
    '    <domain-config cleartextTrafficPermitted="true">\n'
    '        <domain includeSubdomains="false">localhost</domain>\n'
    '    </domain-config>\n'
    '</network-security-config>\n',
    encoding="utf-8",
)
