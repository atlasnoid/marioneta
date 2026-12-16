# PlatformIO pre-build hook: regenerate src/ui_gz.h from ui/ so `pio run` always ships the current UI.
# (The generated header is also committed, so building works without Python extras.)
Import("env")  # noqa: F821  (provided by PlatformIO/SCons)
import pathlib, sys
root = pathlib.Path(env["PROJECT_DIR"])  # noqa: F821
sys.path.insert(0, str(root / "tools"))
import build_ui
build_ui.main()
