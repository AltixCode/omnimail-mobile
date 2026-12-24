#!/usr/bin/env python3
"""App Store signing for CI with no keychain, login session or per-machine setup.

Apple's ``codesign`` fails with errSecInternalComponent on a runner that runs as a
launchd daemon (and did so on Atas-Mac-Mini even from a login session), so the
archive is built unsigned and signed by rcodesign straight from the p12. Everything
signing needs comes from the pipeline: the p12 and the App Store Connect API key are
secrets, and the App Store profiles are issued through the API during the job.
Ported from Aetherfin's Scripts/ci/appstore_signing.py.

    ios_sign.py clean-p12 --p12 org.p12 --out dist.p12
    ios_sign.py profiles --app <X.app> --cert-serial <hex> --out build/signing.json
    ios_sign.py sign --app <X.app> --signing build/signing.json --ios-dir ios \\
        --rcodesign <path> --p12 dist.p12 --p12-password-file <path> --ipa out.ipa
    ios_sign.py testers --bundle-id <id> --build <number>

Environment: APP_STORE_CONNECT_API_KEY_ID, _ISSUER, _CONTENT (profiles);
IOS_CERTIFICATE_PASSWORD, NEW_P12_PASSWORD (clean-p12).
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import pathlib
import plistlib
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

API = "https://api.appstoreconnect.apple.com/v1"
ATTEMPTS = 5
NESTED_CODE = (".framework", ".dylib", ".appex", ".xpc")
OPENSSL = "/usr/bin/openssl" if os.path.exists("/usr/bin/openssl") else "openssl"


# --- App Store Connect ---------------------------------------------------------


def b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def der_to_raw(der: bytes, size: int = 32) -> bytes:
    """DER ``SEQUENCE { INTEGER r, INTEGER s }`` to the raw ``r || s`` JWS wants."""
    if not der or der[0] != 0x30:
        raise SystemExit("openssl did not return a DER signature")
    at = 2 if der[1] < 0x80 else 2 + (der[1] & 0x7F)
    parts = []
    for _ in range(2):
        length = der[at + 1]
        parts.append(der[at + 2 : at + 2 + length].lstrip(b"\x00").rjust(size, b"\x00"))
        at += 2 + length
    return parts[0] + parts[1]


class Apple:
    def __init__(self, key_id: str, issuer: str, key_pem: str) -> None:
        self.key_id, self.issuer = key_id, issuer
        handle, self.key_path = tempfile.mkstemp(suffix=".p8")
        with os.fdopen(handle, "w") as out:
            out.write(key_pem)

    def close(self) -> None:
        os.unlink(self.key_path)

    def token(self) -> str:
        now = int(time.time())
        header = {"alg": "ES256", "kid": self.key_id, "typ": "JWT"}
        claims = {"iss": self.issuer, "iat": now, "exp": now + 15 * 60, "aud": "appstoreconnect-v1"}
        signing_input = f"{b64(json.dumps(header).encode())}.{b64(json.dumps(claims).encode())}"
        proc = subprocess.run(
            [OPENSSL, "dgst", "-sha256", "-sign", self.key_path],
            input=signing_input.encode(),
            capture_output=True,
        )
        if proc.returncode != 0:
            raise SystemExit(f"openssl refused to sign: {proc.stderr.decode()[:200]}")
        return f"{signing_input}.{b64(der_to_raw(proc.stdout))}"

    def call(self, method: str, path: str, body: dict | None = None) -> dict:
        url = path if path.startswith("https://") else API + path
        data = json.dumps(body).encode() if body is not None else None
        for attempt in range(1, ATTEMPTS + 1):
            request = urllib.request.Request(url, data=data, method=method)
            request.add_header("Authorization", f"Bearer {self.token()}")
            if data is not None:
                request.add_header("Content-Type", "application/json")
            try:
                with urllib.request.urlopen(request, timeout=60) as response:
                    raw = response.read()
                return json.loads(raw) if raw else {}
            except urllib.error.HTTPError as error:
                detail = error.read().decode(errors="replace")[:400]
                raise SystemExit(f"{method} {url} -> {error.code}: {detail}") from None
            except OSError as error:
                # A write that may have reached Apple is not sent twice.
                never_sent = isinstance(getattr(error, "reason", None), ConnectionRefusedError)
                if attempt == ATTEMPTS or not (method == "GET" or never_sent):
                    raise SystemExit(f"{method} {url} -> {error}") from None
                print(f"{method} {url} -> {error}; retrying")
                time.sleep(5 * attempt)


def apple_from_env() -> Apple:
    return Apple(
        os.environ["APP_STORE_CONNECT_API_KEY_ID"],
        os.environ["APP_STORE_CONNECT_API_KEY_ISSUER"],
        os.environ["APP_STORE_CONNECT_API_KEY_CONTENT"],
    )


def q(value: str) -> str:
    return urllib.parse.quote(value, safe="")


def find_certificate(apple: Apple, serial: str) -> dict:
    want = serial.strip().upper().lstrip("0")
    for kind in ("DISTRIBUTION", "IOS_DISTRIBUTION"):
        url = f"/certificates?filter[certificateType]={kind}&limit=200"
        for cert in apple.call("GET", url).get("data", []):
            if cert["attributes"].get("serialNumber", "").upper().lstrip("0") == want:
                return cert
    raise SystemExit(f"App Store Connect has no distribution certificate with serial {serial}")


def profile_for(apple: Apple, bundle: dict, cert: dict) -> dict:
    """The App Store profile for one bundle id and certificate, creating it if needed."""
    name = f"{bundle['attributes']['identifier']} CI {cert['id'][:6]}"
    existing = apple.call("GET", f"/profiles?filter[name]={q(name)}&include=certificates,bundleId")
    for profile in existing.get("data", []):
        rel = profile.get("relationships", {})
        certs = {c["id"] for c in (rel.get("certificates", {}).get("data") or [])}
        owner = (rel.get("bundleId", {}).get("data") or {}).get("id")
        if (
            profile["attributes"].get("profileState") == "ACTIVE"
            and cert["id"] in certs
            and owner == bundle["id"]
        ):
            return apple.call("GET", f"/profiles/{profile['id']}")["data"]
        # Stale profile under our own name (capability change, old certificate).
        apple.call("DELETE", f"/profiles/{profile['id']}")
    created = apple.call(
        "POST",
        "/profiles",
        {
            "data": {
                "type": "profiles",
                "attributes": {"name": name, "profileType": "IOS_APP_STORE"},
                "relationships": {
                    "bundleId": {"data": {"type": "bundleIds", "id": bundle["id"]}},
                    "certificates": {"data": [{"type": "certificates", "id": cert["id"]}]},
                },
            }
        },
    )["data"]
    return apple.call("GET", f"/profiles/{created['id']}")["data"]


# --- TestFlight ----------------------------------------------------------------


def app_record(apple: Apple, bundle_id: str) -> str | None:
    # filter[bundleId] also returns ids that merely start with this one.
    found = apple.call("GET", f"/apps?filter[bundleId]={q(bundle_id)}&limit=200").get("data", [])
    return next((a["id"] for a in found if a["attributes"]["bundleId"] == bundle_id), None)


def uploaded_builds(apple: Apple, bundle_id: str) -> list[str]:
    app = app_record(apple, bundle_id)
    if app is None:
        return []
    url = f"/builds?filter[app]={app}&sort=-uploadedDate&limit=200&fields[builds]=version"
    return [b["attributes"]["version"] for b in apple.call("GET", url).get("data", [])]


def build_number(current: str, uploaded: list[str]) -> str:
    """What Xcode's export did: never offer Apple a number it has already passed."""

    def parts(version: str) -> list[int]:
        return [int(p) for p in version.split(".")]

    highest = max(uploaded, key=parts, default=None)
    if highest is None or parts(current) > parts(highest):
        return current
    *head, last = parts(highest)
    return ".".join(map(str, [*head, last + 1]))


def link_testers(apple: Apple, bundle_id: str, build: str, attempts: int = 30) -> str:
    """An upload is not availability: put the build in the internal group."""
    app = app_record(apple, bundle_id)
    if app is None:
        raise SystemExit(f"App Store Connect has no app for {bundle_id}")
    groups = apple.call("GET", f"/apps/{app}/betaGroups").get("data", [])
    group = next((g for g in groups if g["attributes"]["isInternalGroup"]), None)
    if group is None:
        raise SystemExit(f"{bundle_id} has no internal TestFlight group")

    for attempt in range(1, attempts + 1):
        found = apple.call("GET", f"/builds?filter[app]={app}&filter[version]={q(build)}").get("data", [])
        if found:
            break
        print(f"build {build} is not listed yet ({attempt}/{attempts})")
        time.sleep(30)
    else:
        raise SystemExit(f"Apple never listed build {build}")
    new = found[0]["id"]

    name = group["attributes"].get("name")
    if group["attributes"].get("hasAccessToAllBuilds"):
        print(f"group '{name}' already receives every build")
    else:
        url = f"/betaGroups/{group['id']}/relationships/builds"
        listed = apple.call("GET", f"/betaGroups/{group['id']}/builds?limit=50").get("data", [])
        older = [b["id"] for b in listed]
        # Added first, so a failure never leaves the group with nothing.
        if new not in older:
            apple.call("POST", url, {"data": [{"type": "builds", "id": new}]})
        stale = [{"type": "builds", "id": i} for i in older if i != new]
        if stale:
            apple.call("DELETE", url, {"data": stale})
        print(f"build {build} is in group '{name}'; removed {len(stale)} older")
    state = apple.call("GET", f"/builds/{new}/buildBetaDetail")["data"]["attributes"]["internalBuildState"]
    print(f"internal state: {state}")
    return state


# --- the app bundle ------------------------------------------------------------


def raise_build_number(app: pathlib.Path, uploaded: list[str]) -> None:
    """Sets the number on the app and its extensions, and tells later steps."""
    info = plistlib.loads((app / "Info.plist").read_bytes())
    number = build_number(str(info["CFBundleVersion"]), uploaded)
    if number != info["CFBundleVersion"]:
        print(f"build number {info['CFBundleVersion']} is taken; using {number}")
    for bundle in [app, *app.rglob("*.appex")]:
        path = bundle / "Info.plist"
        data = path.read_bytes()
        plist = plistlib.loads(data)
        plist["CFBundleVersion"] = number
        fmt = plistlib.FMT_BINARY if data.startswith(b"bplist") else plistlib.FMT_XML
        path.write_bytes(plistlib.dumps(plist, fmt=fmt))
    if os.environ.get("GITHUB_ENV"):
        with open(os.environ["GITHUB_ENV"], "a") as env:
            env.write(f"IPA_BUILD={number}\nIPA_BUNDLE_ID={info['CFBundleIdentifier']}\n")


def bundle_id_of(bundle: pathlib.Path) -> str:
    return plistlib.loads((bundle / "Info.plist").read_bytes())["CFBundleIdentifier"]


def nested_code(app: pathlib.Path) -> list[pathlib.Path]:
    found = [p for p in app.rglob("*") if p.suffix in NESTED_CODE and not p.is_symlink()]
    return sorted(found, key=lambda p: (-len(p.parts), str(p)))


def profiled_bundle_ids(app: pathlib.Path) -> list[str]:
    """The app and each extension carry their own provisioning profile."""
    return [bundle_id_of(app)] + sorted(bundle_id_of(p) for p in app.rglob("*.appex"))


def entitlements_file(ios_dir: pathlib.Path, target: str) -> pathlib.Path | None:
    path = ios_dir / target / f"{target}.entitlements"
    return path if path.is_file() else None


def export_entitlements(source: dict, team: str, bundle_id: str) -> dict:
    """What Xcode's App Store export signs with, starting from the target's file."""
    variables = {
        "AppIdentifierPrefix": f"{team}.",
        "TeamIdentifierPrefix": f"{team}.",
        "PRODUCT_BUNDLE_IDENTIFIER": bundle_id,
        "CFBundleIdentifier": bundle_id,
    }

    def substitute(match: re.Match) -> str:
        if match[1] not in variables:
            raise SystemExit(f"entitlements use $({match[1]}), which this script cannot expand")
        return variables[match[1]]

    def expand(value):
        if isinstance(value, str):
            return re.sub(r"\$\((\w+)\)", substitute, value)
        if isinstance(value, list):
            return [expand(v) for v in value]
        if isinstance(value, dict):
            return {k: expand(v) for k, v in value.items()}
        return value

    result = expand(source)
    if "aps-environment" in result:
        result["aps-environment"] = "production"
    result.update(
        {
            "application-identifier": f"{team}.{bundle_id}",
            "com.apple.developer.team-identifier": team,
            "get-task-allow": False,
            "beta-reports-active": True,
        }
    )
    return result


def granted(value: object, grant: object) -> bool:
    if isinstance(value, list):
        pool = grant if isinstance(grant, list) else [grant]
        return all(any(granted(v, g) for g in pool) for v in value)
    if isinstance(value, str) and isinstance(grant, str) and grant.endswith("*"):
        return value.startswith(grant[:-1])
    return value == grant


def refused(entitlements: dict, allowed: dict) -> list[str]:
    return [k for k, v in entitlements.items() if k not in allowed or not granted(v, allowed[k])]


def profile_plist(path: str) -> dict:
    """The XML inside a .mobileprovision; ``security cms`` fails in a daemon session."""
    data = pathlib.Path(path).read_bytes()
    start, end = data.find(b"<?xml"), data.find(b"</plist>")
    if start < 0 or end < 0:
        raise SystemExit(f"{path} holds no plist")
    return plistlib.loads(data[start : end + len(b"</plist>")])


def swift_support(app: pathlib.Path) -> dict[str, pathlib.Path]:
    """Originals of embedded Swift runtime libraries (ITMS-90426 without them)."""
    embedded = sorted({p.name for p in app.rglob("libswift*.dylib") if not p.is_symlink()})
    if not embedded:
        return {}
    swiftc = subprocess.run(["xcrun", "--find", "swiftc"], capture_output=True, text=True, check=True)
    lib = pathlib.Path(swiftc.stdout.strip()).parents[1] / "lib"
    sources = [app.parents[2] / "SwiftSupport" / "iphoneos"]
    sources += sorted(lib.glob("swift*/iphoneos"), reverse=True)
    found = {}
    for name in embedded:
        match = next((d / name for d in sources if (d / name).is_file()), None)
        if match is None:
            raise SystemExit(f"{app.name} embeds {name} but no original of it was found")
        found[name] = match
    return found


# --- the p12 -------------------------------------------------------------------


def pem_blocks(text: str, kind: str) -> list[str]:
    blocks, current = [], None
    for line in text.splitlines():
        if line.startswith("-----BEGIN ") and kind in line:
            current = [line]
        elif current is not None:
            current.append(line)
            if line.startswith("-----END "):
                blocks.append("\n".join(current) + "\n")
                current = None
    return blocks


def openssl(args: list[str], data: str = "", env: dict | None = None) -> str:
    return subprocess.run(
        [OPENSSL, *args], input=data.encode(), capture_output=True, check=True, env=env
    ).stdout.decode()


def distribution_identity(certs: list[str], keys: list[str]) -> tuple[str, str]:
    for cert in certs:
        subject = openssl(["x509", "-noout", "-subject"], cert)
        if "Apple Distribution" in subject or "iPhone Distribution" in subject:
            modulus = openssl(["x509", "-noout", "-modulus"], cert)
            for key in keys:
                if openssl(["rsa", "-noout", "-modulus"], key) == modulus:
                    return cert, key
    raise SystemExit("the p12 holds no Apple Distribution certificate with its key")


def cmd_clean_p12(args: argparse.Namespace) -> int:
    """rcodesign refuses a p12 with two keys, so keep the distribution identity only."""
    env = {"PATH": "/usr/bin:/bin", "P12PW": os.environ["IOS_CERTIFICATE_PASSWORD"]}
    read = ["pkcs12", "-in", args.p12, "-passin", "env:P12PW"]
    certs = pem_blocks(openssl(read + ["-nokeys"], env=env), "CERTIFICATE")
    keys = pem_blocks(openssl(read + ["-nocerts", "-nodes"], env=env), "PRIVATE KEY")
    cert, key = distribution_identity(certs, keys)
    # The key travels through a pipe, never a file.
    read_end, write_end = os.pipe()
    os.write(write_end, key.encode())
    os.close(write_end)
    try:
        subprocess.run(
            [OPENSSL, "pkcs12", "-export", "-in", "/dev/stdin", "-inkey", f"/dev/fd/{read_end}",
             "-passout", "env:OUTPW", "-out", args.out, "-name", "Apple Distribution"],
            input=cert.encode(),
            capture_output=True,
            check=True,
            env={"PATH": "/usr/bin:/bin", "OUTPW": os.environ["NEW_P12_PASSWORD"]},
            pass_fds=(read_end,),
        )
    finally:
        os.close(read_end)
    os.chmod(args.out, 0o600)
    print("rebuilt the p12 with the distribution identity only")
    return 0


# --- commands ------------------------------------------------------------------


def cmd_profiles(args: argparse.Namespace) -> int:
    apple = apple_from_env()
    out = pathlib.Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    try:
        cert = find_certificate(apple, args.cert_serial)
        result = {}
        for bundle_id in profiled_bundle_ids(pathlib.Path(args.app)):
            matches = apple.call("GET", f"/bundleIds?filter[identifier]={q(bundle_id)}&limit=200")
            bundle = next(
                (b for b in matches.get("data", []) if b["attributes"]["identifier"] == bundle_id), None
            )
            if bundle is None:
                raise SystemExit(f"bundle id {bundle_id} is not registered with Apple")
            attrs = profile_for(apple, bundle, cert)["attributes"]
            if attrs.get("profileState") != "ACTIVE" or not attrs.get("profileContent"):
                raise SystemExit(f"profile for {bundle_id} is not usable: {attrs.get('profileState')}")
            path = out.parent / f"{attrs['uuid']}.mobileprovision"
            path.write_bytes(base64.b64decode(attrs["profileContent"]))
            result[bundle_id] = str(path.resolve())
            print(f"{bundle_id}: profile '{attrs['name']}' expires {attrs.get('expirationDate')}")
        out.write_text(json.dumps(result, indent=2))
        app = pathlib.Path(args.app)
        raise_build_number(app, uploaded_builds(apple, bundle_id_of(app)))
        return 0
    finally:
        apple.close()


def cmd_testers(args: argparse.Namespace) -> int:
    apple = apple_from_env()
    try:
        link_testers(apple, args.bundle_id, args.build)
        return 0
    finally:
        apple.close()


def rcodesign(args: argparse.Namespace, target: pathlib.Path, entitlements: str | None = None) -> None:
    # --shallow: nested code is signed on its own first. App Store signatures carry no timestamp.
    command = [args.rcodesign, "sign", "--shallow", "--p12-file", args.p12,
               "--p12-password-file", args.p12_password_file, "--timestamp-url", "none"]
    if entitlements:
        command += ["--entitlements-xml-file", entitlements]
    result = subprocess.run(command + [str(target)], capture_output=True, text=True)
    if result.returncode != 0:
        raise SystemExit(f"rcodesign could not sign {target.name}:\n{result.stderr[-2000:]}")


def cmd_sign(args: argparse.Namespace) -> int:
    app = pathlib.Path(args.app)
    profiles = json.loads(pathlib.Path(args.signing).read_text())
    support = swift_support(app)

    def sign_profiled(bundle: pathlib.Path, scratch: str) -> None:
        bundle_id = bundle_id_of(bundle)
        provision = profile_plist(profiles[bundle_id])
        target = plistlib.loads((bundle / "Info.plist").read_bytes()).get("CFBundleExecutable", bundle.stem)
        source_file = entitlements_file(pathlib.Path(args.ios_dir), target)
        source = plistlib.loads(source_file.read_bytes()) if source_file else {}
        entitlements = export_entitlements(source, provision["TeamIdentifier"][0], bundle_id)
        missing = refused(entitlements, provision["Entitlements"])
        if missing:
            raise SystemExit(
                f"the profile for {bundle_id} does not grant: {', '.join(missing)}. "
                "Enable the capability on the App ID, then re-run."
            )
        shutil.copyfile(profiles[bundle_id], bundle / "embedded.mobileprovision")
        path = pathlib.Path(scratch) / f"{bundle_id}.plist"
        path.write_bytes(plistlib.dumps(entitlements))
        rcodesign(args, bundle, str(path))
        print(f"signed {bundle.name}: {sorted(entitlements)}")

    with tempfile.TemporaryDirectory() as scratch:
        for code in nested_code(app):
            if code.suffix == ".appex":
                sign_profiled(code, scratch)
            else:
                rcodesign(args, code)
        sign_profiled(app, scratch)
    subprocess.run(["codesign", "--verify", "--deep", "--strict", str(app)], check=True)

    ipa = pathlib.Path(args.ipa)
    ipa.parent.mkdir(parents=True, exist_ok=True)
    ipa.unlink(missing_ok=True)
    with tempfile.TemporaryDirectory() as stage:
        payload = pathlib.Path(stage) / "Payload"
        payload.mkdir()
        subprocess.run(["ditto", str(app), str(payload / app.name)], check=True)
        if support:
            folder = pathlib.Path(stage) / "SwiftSupport" / "iphoneos"
            folder.mkdir(parents=True)
            for name, source in support.items():
                subprocess.run(["ditto", str(source), str(folder / name)], check=True)
        subprocess.run(["ditto", "-c", "-k", "--norsrc", stage, str(ipa)], check=True)
    print(f"packaged {ipa}")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(required=True)

    def command(name, func, *flags):
        p = sub.add_parser(name)
        for flag in flags:
            p.add_argument(flag, required=True)
        p.set_defaults(func=func)

    command("testers", cmd_testers, "--bundle-id", "--build")
    command("clean-p12", cmd_clean_p12, "--p12", "--out")
    command("profiles", cmd_profiles, "--app", "--cert-serial", "--out")
    command("sign", cmd_sign, "--app", "--signing", "--ios-dir", "--rcodesign", "--p12",
            "--p12-password-file", "--ipa")
    args = parser.parse_args()
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
