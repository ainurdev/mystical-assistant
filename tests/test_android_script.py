"""mobile/scripts/android.sh on a computer that isn't this one: which system image, CPU and SDK
folder it picks, and that its emulator starts, detached, where there is no `setsid`.

A copy of the script runs with stand-ins for uname, sysctl, adb, npx and the emulator, and a PATH
that holds nothing else but what it needs, so a tool a Mac lacks is missing here too. No Android
SDK is needed. It can't show that a real emulator boots on a Mac: only a Mac can."""

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parent.parent / "mobile" / "scripts" / "android.sh"
IMAGES = "system-images/android-36/google_apis_playstore"
TOOLS = ["bash", "cat", "cp", "dirname", "env", "grep", "mkdir", "perl", "seq", "sleep", "tr"]

# Writes down how it was started. The emulator's group and session are its own when they are its pid.
EMULATOR = f"""#!{sys.executable}
import json, os, signal, sys
said = {{"args": sys.argv[1:], "pid": os.getpid(), "pgid": os.getpgrp(), "sid": os.getsid(0),
        "hup": signal.getsignal(signal.SIGHUP) == signal.SIG_IGN, "home": os.environ["ANDROID_AVD_HOME"],
        "adb": os.environ["ANDROID_ADB_SERVER_PORT"]}}
out = os.path.join(os.path.dirname(__file__), "said.json")
with open(out + ".part", "w") as f:
    json.dump(said, f)
os.rename(out + ".part", out)
"""
ADB = """#!/bin/sh
case "$*" in *getprop*) [ -e "$ANDROID_HOME/emulator/said.json" ] && echo 1 ;; *get-state*) exit 1 ;; esac
exit 0
"""


class Computer:
    def __init__(self, root, system, cpu, arm=None, setsid=False):
        self.root, self.bin, self.home = root, root / "bin", root / "home"
        self.script = root / "repo/mobile/scripts/android.sh"
        self.state = root / "repo/.mystical/android"
        self.sdk = self.home / ("Library/Android/sdk" if system == "Darwin" else "Android/Sdk")
        self.config = self.state / "avd/mystical-app.avd/config.ini"
        for d in (self.bin, self.script.parent, self.sdk / "emulator", self.sdk / "platform-tools"):
            d.mkdir(parents=True)
        shutil.copy(SCRIPT, self.script)
        for tool in TOOLS + (["setsid", "nohup"] if setsid else []):
            at = shutil.which(tool)
            if not at:
                pytest.skip(f"no {tool} here")
            (self.bin / tool).symlink_to(at)
        self.fake(self.bin / "uname", f'#!/bin/sh\n[ "$1" = -s ] && echo {system} || echo {cpu}\n')
        self.fake(self.bin / "sysctl", f"#!/bin/sh\necho {arm}\n" if arm is not None else "#!/bin/sh\nexit 1\n")
        self.fake(self.sdk / "platform-tools/adb", ADB)
        self.fake(self.sdk / "emulator/emulator", EMULATOR)

    def fake(self, path, text):
        path.write_text(text, encoding="utf-8")
        path.chmod(0o755)

    def run(self, *args, **env):
        return subprocess.run([str(self.bin / "bash"), str(self.script), *args], capture_output=True, text=True, timeout=60,
                              env={"PATH": str(self.bin), "HOME": str(self.home), **env})

    def said(self):
        return json.loads((self.sdk / "emulator/said.json").read_text(encoding="utf-8"))


COMPUTERS = [
    # system, uname -m, sysctl hw.optional.arm64, the image's ABI, hw.cpu.arch
    ("Linux", "x86_64", None, "x86_64", "x86_64"),
    ("Linux", "aarch64", None, "arm64-v8a", "arm64"),
    ("Darwin", "arm64", 1, "arm64-v8a", "arm64"),
    ("Darwin", "x86_64", 1, "arm64-v8a", "arm64"),   # a shell under Rosetta
    ("Darwin", "x86_64", None, "x86_64", "x86_64"),
]


@pytest.mark.parametrize("system, cpu, arm, abi, arch", COMPUTERS)
def test_the_image_and_the_device_are_for_this_cpu(tmp_path, system, cpu, arm, abi, arch):
    pc = Computer(tmp_path, system, cpu, arm)
    asked = pc.run("sdk")
    assert f"missing  {pc.sdk}/{IMAGES}/{abi}\n" in asked.stdout, asked.stderr
    assert asked.returncode == 1
    if system == "Darwin" and not os.path.exists("/usr/libexec/java_home"):   # a real Mac names its own JDK
        brew = "/opt/homebrew" if arm or cpu == "arm64" else "/usr/local"
        assert f" {brew}/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home/bin\n" in asked.stdout

    started = pc.run("emulator")
    assert started.returncode == 0, started.stderr
    config = pc.config.read_text(encoding="utf-8").splitlines()
    assert {f"abi.type={abi}", f"hw.cpu.arch={arch}", f"image.sysdir.1={IMAGES}/{abi}/"} <= set(config)


def test_an_unknown_cpu_is_said(tmp_path):
    r = Computer(tmp_path, "Linux", "riscv64").run("sdk")
    assert r.returncode == 1 and "no Android system image for this CPU (riscv64)" in r.stderr


@pytest.mark.parametrize("setsid", [True, False])
def test_the_emulator_starts_detached_with_and_without_setsid(tmp_path, setsid):
    pc = Computer(tmp_path, "Linux" if setsid else "Darwin", "x86_64" if setsid else "arm64", setsid=setsid)
    r = pc.run("emulator")
    assert r.returncode == 0 and "emulator-5640 is ready" in r.stdout, r.stderr
    said = pc.said()
    assert said["pid"] == said["pgid"] == said["sid"], "a session of its own"
    assert said["hup"], "outlives the terminal"
    assert said["args"][:4] == ["-avd", "mystical-app", "-port", "5640"] and "-no-window" in said["args"]
    assert said["home"] == str(pc.state / "avd") and said["adb"] == "5138"


def test_a_device_made_for_another_cpu_is_made_again_and_one_that_fits_is_kept(tmp_path):
    pc = Computer(tmp_path, "Darwin", "arm64")
    pc.config.parent.mkdir(parents=True)
    pc.config.write_text("abi.type=x86_64\n", encoding="utf-8")
    assert pc.run("emulator").returncode == 0
    assert "abi.type=arm64-v8a" in pc.config.read_text(encoding="utf-8")
    pc.config.write_text("abi.type = arm64-v8a\nhw.ramSize=4096\n", encoding="utf-8")   # as the emulator writes it
    assert pc.run("emulator").returncode == 0
    assert pc.config.read_text(encoding="utf-8") == "abi.type = arm64-v8a\nhw.ramSize=4096\n"


@pytest.mark.parametrize("variant, task", [("debug", "assembleDebug"), ("release", "assembleRelease"), ("mock", "assembleDebug")])
def test_a_build_is_for_this_cpu_unless_asked(tmp_path, variant, task):
    pc = Computer(tmp_path, "Darwin", "arm64")
    built = "debug" if variant == "mock" else variant
    pc.fake(pc.bin / "npx", "#!/bin/sh\nmkdir -p android\n")
    pc.fake(pc.bin / "gradle", '#!/bin/sh\necho "gradle $*"\n'
            f"mkdir -p app/build/outputs/apk/{built} && echo x >app/build/outputs/apk/{built}/app-{built}.apk\n")
    r = pc.run("build", variant, MYSTICAL_GRADLE="gradle")
    assert r.returncode == 0, r.stderr
    assert f"gradle app:{task} " in r.stdout and "-PreactNativeArchitectures=arm64-v8a " in r.stdout
    assert (pc.state / f"apk/app-{variant}.apk").exists()
    r = pc.run("build", variant, MYSTICAL_GRADLE="gradle", MYSTICAL_ABI="x86_64")
    assert "-PreactNativeArchitectures=x86_64 " in r.stdout, r.stderr
