import io, os, pathlib, plistlib, subprocess, tempfile, unittest, urllib.error
from unittest import mock

import ios_sign


class ExportEntitlements(unittest.TestCase):
    def test_push_is_switched_to_production_and_identity_is_added(self):
        out = ios_sign.export_entitlements({"aps-environment": "development"}, "TEAM", "com.x.app")
        self.assertEqual(out["aps-environment"], "production")
        self.assertEqual(out["application-identifier"], "TEAM.com.x.app")
        self.assertEqual(out["com.apple.developer.team-identifier"], "TEAM")
        self.assertFalse(out["get-task-allow"])
        self.assertTrue(out["beta-reports-active"])

    def test_xcode_variables_are_expanded(self):
        out = ios_sign.export_entitlements(
            {"keychain-access-groups": ["$(AppIdentifierPrefix)com.x.shared"],
             "a": "$(PRODUCT_BUNDLE_IDENTIFIER)"}, "TEAM", "com.x.app")
        self.assertEqual(out["keychain-access-groups"], ["TEAM.com.x.shared"])
        self.assertEqual(out["a"], "com.x.app")

    def test_an_unknown_variable_stops_the_build(self):
        with self.assertRaises(SystemExit):
            ios_sign.export_entitlements({"a": ["$(NOPE)"]}, "TEAM", "com.x.app")

    def test_no_push_entitlement_is_not_invented(self):
        self.assertNotIn("aps-environment", ios_sign.export_entitlements({}, "T", "b"))


class Granted(unittest.TestCase):
    def test_refused_lists_what_the_profile_lacks(self):
        allowed = {"application-identifier": "TEAM.*", "get-task-allow": False,
                   "com.apple.security.application-groups": ["group.a"]}
        ents = {"application-identifier": "TEAM.com.x", "get-task-allow": False,
                "com.apple.security.application-groups": ["group.b"], "aps-environment": "production"}
        self.assertEqual(ios_sign.refused(ents, allowed),
                         ["com.apple.security.application-groups", "aps-environment"])


class Layout(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def bundle(self, rel, bundle_id):
        path = self.root / rel
        path.mkdir(parents=True)
        (path / "Info.plist").write_bytes(plistlib.dumps({"CFBundleIdentifier": bundle_id}))
        return path

    def test_app_and_extensions_each_need_a_profile(self):
        app = self.bundle("App.app", "com.x.app")
        self.bundle("App.app/PlugIns/Widget.appex", "com.x.app.widget")
        self.bundle("App.app/Frameworks/Lib.framework", "org.lib")
        self.assertEqual(ios_sign.profiled_bundle_ids(app), ["com.x.app", "com.x.app.widget"])

    def test_nested_code_is_signed_innermost_first(self):
        app = self.bundle("App.app", "com.x.app")
        self.bundle("App.app/PlugIns/W.appex", "com.x.app.w")
        self.bundle("App.app/PlugIns/W.appex/Frameworks/Deep.framework", "d")
        self.assertEqual([p.name for p in ios_sign.nested_code(app)], ["Deep.framework", "W.appex"])

    def test_entitlements_file_is_found_by_target_name(self):
        ios = self.root / "ios"
        (ios / "App").mkdir(parents=True)
        (ios / "Pods" / "App").mkdir(parents=True)
        (ios / "App" / "App.entitlements").write_bytes(plistlib.dumps({}))
        self.assertEqual(ios_sign.entitlements_file(ios, "App"), ios / "App" / "App.entitlements")
        self.assertIsNone(ios_sign.entitlements_file(ios, "Widget"))


class FakeApple:
    def __init__(self, existing):
        self.existing, self.calls = existing, []

    def call(self, method, path, body=None):
        self.calls.append((method, path.split("?")[0]))
        if method == "POST":
            return {"data": {"id": "new"}}
        if "filter[name]" in path:
            return {"data": self.existing}
        return {"data": {"id": path.rsplit("/", 1)[-1]}}


def profile(pid, state, cert, bundle):
    return {"id": pid, "attributes": {"profileState": state},
            "relationships": {"certificates": {"data": [{"id": cert}]}, "bundleId": {"data": {"id": bundle}}}}


class ProfileFor(unittest.TestCase):
    bundle = {"id": "B", "attributes": {"identifier": "com.x.app"}}

    def test_a_usable_profile_is_reused(self):
        apple = FakeApple([profile("old", "ACTIVE", "CERT", "B")])
        self.assertEqual(ios_sign.profile_for(apple, self.bundle, {"id": "CERT"})["id"], "old")
        self.assertNotIn("POST", [m for m, _ in apple.calls])

    def test_a_stale_profile_is_replaced(self):
        apple = FakeApple([profile("old", "INVALID", "CERT", "B")])
        self.assertEqual(ios_sign.profile_for(apple, self.bundle, {"id": "CERT"})["id"], "new")
        self.assertIn(("DELETE", "/profiles/old"), apple.calls)


class Retry(unittest.TestCase):
    """A dropped connection to Apple must not fail a half-hour build."""

    def call(self, method, outcomes):
        self.sent = []

        def urlopen(request, timeout):
            self.sent.append(request.get_method())
            outcome = outcomes[len(self.sent) - 1]
            if isinstance(outcome, BaseException):
                raise outcome
            return io.BytesIO(outcome)

        apple = ios_sign.Apple("k", "i", "pem")
        apple.token = lambda: "t"
        try:
            with mock.patch.object(ios_sign.urllib.request, "urlopen", urlopen), mock.patch.object(ios_sign.time, "sleep"):
                return apple.call(method, "/x")
        finally:
            apple.close()

    def test_a_read_is_retried(self):
        dropped = [urllib.error.URLError(OSError("tls")), TimeoutError(), b'{"a": 1}']
        self.assertEqual(self.call("GET", dropped), {"a": 1})
        self.assertEqual(len(self.sent), 3)

    def test_a_write_is_retried_only_when_it_never_left(self):
        self.call("POST", [urllib.error.URLError(ConnectionRefusedError()), b"{}"])
        self.assertEqual(len(self.sent), 2)
        with self.assertRaises(SystemExit):
            self.call("POST", [urllib.error.URLError(TimeoutError()), b"{}"])
        self.assertEqual(len(self.sent), 1)

    def test_it_gives_up(self):
        with self.assertRaisesRegex(SystemExit, "GET .*/x"):
            self.call("GET", [urllib.error.URLError(OSError("down"))] * 9)
        self.assertEqual(len(self.sent), 5)


class BuildNumber(unittest.TestCase):
    """Xcode's export used to raise the number past Apple's; nothing else does now."""

    def test_a_higher_number_is_kept(self):
        self.assertEqual(ios_sign.build_number("44", ["17", "12"]), "44")
        self.assertEqual(ios_sign.build_number("5", []), "5")

    def test_a_used_or_lower_number_goes_one_past_the_highest(self):
        self.assertEqual(ios_sign.build_number("1", ["9", "17"]), "18")
        self.assertEqual(ios_sign.build_number("17", ["17"]), "18")
        self.assertEqual(ios_sign.build_number("1.2.0", ["1.10.0", "1.9"]), "1.10.1")

    def test_only_this_apps_uploads_count(self):
        class Apple:
            def call(self, method, path, body=None):
                if path.startswith("/apps?"):
                    return {"data": [{"id": "1", "attributes": {"bundleId": "com.x.app.other"}},
                                     {"id": "2", "attributes": {"bundleId": "com.x.app"}}]}
                assert "filter[app]=2" in path, path
                return {"data": [{"attributes": {"version": "7"}}]}

        self.assertEqual(ios_sign.uploaded_builds(Apple(), "com.x.app"), ["7"])

    def test_app_and_extensions_get_the_same_number_and_ci_is_told(self):
        with tempfile.TemporaryDirectory() as tmp:
            app = pathlib.Path(tmp) / "A.app"
            appex = app / "PlugIns" / "W.appex"
            appex.mkdir(parents=True)
            for folder in (app, appex):
                (folder / "Info.plist").write_bytes(plistlib.dumps({"CFBundleVersion": "1", "Keep": "me", "CFBundleIdentifier": "com.x.app"}))
            env = pathlib.Path(tmp) / "env"
            with mock.patch.dict(os.environ, {"GITHUB_ENV": str(env)}):
                ios_sign.raise_build_number(app, ["17"])
            for folder in (app, appex):
                info = plistlib.loads((folder / "Info.plist").read_bytes())
                self.assertEqual((info["CFBundleVersion"], info["Keep"]), ("18", "me"))
            self.assertEqual(env.read_text(), "IPA_BUILD=18\nIPA_BUNDLE_ID=com.x.app\n")


class TesterApple:
    def __init__(self, all_builds=False, ready_after=0, linked=("old",)):
        self.all_builds, self.ready_after, self.linked, self.writes = all_builds, ready_after, list(linked), []

    def call(self, method, path, body=None):
        if method != "GET":
            self.writes.append((method, [b["id"] for b in body["data"]]))
            return {}
        if path.startswith("/apps?"):
            return {"data": [{"id": "A", "attributes": {"bundleId": "com.x.app"}}]}
        if "/betaGroups?" in path or path.endswith("/betaGroups"):
            return {"data": [
                {"id": "E", "attributes": {"isInternalGroup": False, "name": "Outside"}},
                {"id": "G", "attributes": {"isInternalGroup": True, "name": "Team",
                                           "hasAccessToAllBuilds": self.all_builds}}]}
        if path.startswith("/builds?"):
            assert "filter[version]=18" in path, path
            self.ready_after -= 1
            return {"data": [] if self.ready_after >= 0 else [{"id": "new"}]}
        if path.startswith("/betaGroups/G/builds"):
            return {"data": [{"id": i} for i in self.linked]}
        if path == "/builds/new/buildBetaDetail":
            return {"data": {"attributes": {"internalBuildState": "IN_BETA_TESTING"}}}
        raise AssertionError(path)


class Testers(unittest.TestCase):
    def link(self, apple):
        with mock.patch.object(ios_sign.time, "sleep"):
            return ios_sign.link_testers(apple, "com.x.app", "18")

    def test_the_build_is_added_before_older_ones_are_removed(self):
        apple = TesterApple(ready_after=2)
        self.assertEqual(self.link(apple), "IN_BETA_TESTING")
        self.assertEqual(apple.writes, [("POST", ["new"]), ("DELETE", ["old"])])

    def test_a_group_with_every_build_is_left_alone(self):
        apple = TesterApple(all_builds=True)
        self.link(apple)
        self.assertEqual(apple.writes, [])

    def test_a_build_apple_never_shows_fails(self):
        with self.assertRaisesRegex(SystemExit, "18"):
            self.link(TesterApple(ready_after=999))


class CleanP12(unittest.TestCase):
    """A p12 with two identities comes out holding only the distribution one."""

    def test_only_the_distribution_identity_survives(self):
        ssl = ios_sign.OPENSSL
        with tempfile.TemporaryDirectory() as tmp:
            os.chdir(tmp)
            run = lambda *a: subprocess.run([ssl, *a], check=True, capture_output=True).stdout.decode()
            pem = ""
            for i, cn in enumerate(["Apple Development: A", "Apple Distribution: B"]):
                run("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", f"{i}.key",
                    "-out", f"{i}.crt", "-days", "1", "-subj", f"/CN={cn}")
                pem += pathlib.Path(f"{i}.crt").read_text() + pathlib.Path(f"{i}.key").read_text()
            # LibreSSL exports one key per p12, so feed clean_p12 the PEMs it would read.
            certs = ios_sign.pem_blocks(pem, "CERTIFICATE")
            keys = ios_sign.pem_blocks(pem, "PRIVATE KEY")
            cert, key = ios_sign.distribution_identity(certs, keys)
            self.assertIn("Distribution", run("x509", "-noout", "-subject", "-in", "1.crt"))
            self.assertEqual(cert, certs[1])
            self.assertEqual(key, keys[1])


if __name__ == "__main__":
    unittest.main()
