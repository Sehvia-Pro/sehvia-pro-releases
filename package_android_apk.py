import sys
import zipfile
from pathlib import Path


base_apk = Path(sys.argv[1])
classes_dex = Path(sys.argv[2])
assets_dir = Path(sys.argv[3])
output_apk = Path(sys.argv[4])
extra_asset = Path(sys.argv[5]) if len(sys.argv) > 5 else None
assets = [asset for asset in sorted(assets_dir.rglob("*")) if asset.is_file()]
replacement_names = {"classes.dex"}
replacement_names.update(
    "assets/www/" + asset.relative_to(assets_dir).as_posix() for asset in assets
)
if extra_asset is not None:
    replacement_names.add("assets/www/papierkram-import-data.js")

with zipfile.ZipFile(base_apk, "r") as source, zipfile.ZipFile(output_apk, "w") as target:
    for entry in source.infolist():
        if entry.filename in replacement_names:
            continue
        target.writestr(entry, source.read(entry.filename))
    target.write(classes_dex, "classes.dex", compress_type=zipfile.ZIP_DEFLATED)
    for asset in assets:
        archive_name = "assets/www/" + asset.relative_to(assets_dir).as_posix()
        entry = zipfile.ZipInfo(archive_name, date_time=(1980, 1, 1, 0, 0, 0))
        entry.compress_type = zipfile.ZIP_DEFLATED
        target.writestr(entry, asset.read_bytes())
    if extra_asset is not None:
        entry = zipfile.ZipInfo(
            "assets/www/papierkram-import-data.js",
            date_time=(1980, 1, 1, 0, 0, 0),
        )
        entry.compress_type = zipfile.ZIP_DEFLATED
        target.writestr(entry, extra_asset.read_bytes())
