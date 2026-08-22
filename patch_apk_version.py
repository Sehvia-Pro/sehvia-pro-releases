import struct
import sys
import zipfile
from pathlib import Path


source_path = Path(sys.argv[1])
target_path = Path(sys.argv[2])
old_code = int(sys.argv[3])
new_code = int(sys.argv[4])
old_name = sys.argv[5]
new_name = sys.argv[6]
if len(old_name.encode("utf-16le")) != len(new_name.encode("utf-16le")):
    raise SystemExit("Die neue Versionsbezeichnung muss im Binärmanifest gleich lang sein.")

with zipfile.ZipFile(source_path, "r") as source:
    manifest = source.read("AndroidManifest.xml")
    old_code_bytes = struct.pack("<I", old_code)
    old_name_bytes = old_name.encode("utf-16le")
    if manifest.count(old_code_bytes) != 1 or manifest.count(old_name_bytes) != 1:
        raise SystemExit("Die bisherige APK-Version wurde im Manifest nicht eindeutig gefunden.")
    manifest = manifest.replace(old_code_bytes, struct.pack("<I", new_code), 1)
    manifest = manifest.replace(old_name_bytes, new_name.encode("utf-16le"), 1)
    with zipfile.ZipFile(target_path, "w") as target:
        for entry in source.infolist():
            payload = manifest if entry.filename == "AndroidManifest.xml" else source.read(entry.filename)
            target.writestr(entry, payload)
