import importlib.util
import pathlib

from PyInstaller.archive.readers import CArchiveReader


def pyc_bytes(code_bytes: bytes) -> bytes:
    return importlib.util.MAGIC_NUMBER + (b"\0" * 12) + code_bytes


def extract_strings(data: bytes, min_len: int = 6) -> list[str]:
    strings = []
    current = bytearray()
    for byte in data:
        if 32 <= byte <= 126:
            current.append(byte)
        else:
            if len(current) >= min_len:
                strings.append(current.decode("ascii", errors="ignore"))
            current.clear()
    if len(current) >= min_len:
        strings.append(current.decode("ascii", errors="ignore"))
    return strings


def main() -> int:
    src = pathlib.Path("oscilloscope_appV5.exe")
    out = pathlib.Path("unpacked_oscilloscope_appV5")
    files_dir = out / "carchive_files"
    pyz_dir = out / "pyz_pyc"
    analysis_dir = out / "analysis"

    for directory in (out, files_dir, pyz_dir, analysis_dir):
        directory.mkdir(parents=True, exist_ok=True)

    arc = CArchiveReader(str(src))
    summary = [
        f"source_exe={src.resolve()}",
        f"entries={len(arc.toc)}",
        f"options={arc.options}",
    ]

    for name, meta in arc.toc.items():
        data = arc.extract(name)
        rel = pathlib.Path(*name.split("\\"))
        typecode = meta[-1]
        if typecode in {"s", "m"}:
            target = files_dir / rel.with_suffix(".pyc")
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(pyc_bytes(data))
        else:
            target = files_dir / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)

    pyz = arc.open_embedded_archive("PYZ.pyz")
    summary.append(f"pyz_entries={len(pyz.toc)}")
    for name, meta in pyz.toc.items():
        typecode = meta[0]
        rel = pathlib.Path(*name.split("."))
        if typecode == 1:
            target = pyz_dir / rel / "__init__.pyc"
        elif typecode == 3:
            target = pyz_dir / rel / "__init__.py"
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text("# namespace package\n", encoding="utf-8")
            continue
        else:
            target = pyz_dir / rel.with_suffix(".pyc")

        target.parent.mkdir(parents=True, exist_ok=True)
        raw = pyz.extract(name, raw=True)
        target.write_bytes(pyc_bytes(raw))

    main_strings = extract_strings((files_dir / "oscilloscope_app.pyc").read_bytes())
    (analysis_dir / "oscilloscope_app_strings.txt").write_text(
        "\n".join(dict.fromkeys(main_strings)) + "\n",
        encoding="utf-8",
    )

    (out / "README.txt").write_text("\n".join(summary) + "\n", encoding="utf-8")
    print(f"Wrote extraction to {out.resolve()}")
    print(f"CArchive files: {sum(1 for p in files_dir.rglob('*') if p.is_file())}")
    print(f"PYZ files: {sum(1 for p in pyz_dir.rglob('*') if p.is_file())}")
    print(f"Analysis files: {sum(1 for p in analysis_dir.rglob('*') if p.is_file())}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
