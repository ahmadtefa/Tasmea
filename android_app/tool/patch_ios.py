"""Configure the generated iOS Runner for the bundled recitation engine."""
from pathlib import Path
import plistlib
import re

ios = Path(__file__).resolve().parents[1] / "ios"
info = ios / "Runner/Info.plist"
with info.open("rb") as file:
    settings = plistlib.load(file)

settings["CFBundleDisplayName"] = "تسميع"
settings["NSMicrophoneUsageDescription"] = (
    "يستخدم تسميع الميكروفون عند بدء جلسة التسميع لمقارنة قراءتك بالآيات."
)
settings["NSSpeechRecognitionUsageDescription"] = (
    "يستخدم تسميع التعرّف على الكلام عند اختيار محرّك النظام بدل النموذج المدمج."
)
settings.setdefault("NSAppTransportSecurity", {})["NSAllowsLocalNetworking"] = True
with info.open("wb") as file:
    plistlib.dump(settings, file, sort_keys=False)

# WebKit's WASM SIMD support is available from iOS 16.4.
project = ios / "Runner.xcodeproj/project.pbxproj"
contents = re.sub(
    r"IPHONEOS_DEPLOYMENT_TARGET = [\d.]+;",
    "IPHONEOS_DEPLOYMENT_TARGET = 16.4;",
    project.read_text(encoding="utf-8"),
)
project.write_text(contents, encoding="utf-8")
podfile = ios / "Podfile"
if podfile.exists():
    content = podfile.read_text(encoding="utf-8")
    restriction = "platform :ios, '16.4'"
    content, replaced = re.subn(r"^\s*#?\s*platform :ios,.*$", restriction, content, count=1, flags=re.M)
    podfile.write_text(content if replaced else restriction + "\n" + content, encoding="utf-8")
