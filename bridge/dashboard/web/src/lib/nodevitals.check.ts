import { amount, busy, level, memText, reading, roomiest, setBy, tempText, type Vitals } from "./nodevitals.ts";

const ok = (c: unknown, m: string) => { if (!c) throw new Error(m); console.log(`ok - ${m}`); };
const same = (a: unknown, b: unknown, m: string) => ok(JSON.stringify(a) === JSON.stringify(b), `${m} (${JSON.stringify(a)})`);

const mac: Vitals = { available: true, cpu: 38, mem_used: 14.1, mem_total: 18, mem_pct: 78, disk_free: 23, disk_total: 460, disk_pct: 95, temp: 51 };

same(busy(mac), 78, "busy is the fuller of CPU and memory: the disk at 95% doesn't count");
same(busy({ ...mac, cpu: 91 }), 91, "a busy processor sets it too");
same(busy({ ...mac, cpu: null }), 78, "an unmeasured CPU leaves memory");
same(setBy({ ...mac, cpu: 0, temp: undefined }), "Memory only: CPU isn't measured", "an older Mystical's 0 is no reading");
same(setBy({ ...mac, cpu: 0, temp: null }), "Memory is busier than CPU", "a newer one's is a real 0");
same(busy({ ...mac, cpu: 40, mem_total: 0, mem_pct: 0 }), 40, "memory of 0 in total is not measured, not empty");
same(busy({ ...mac, cpu: null, mem_total: 0 }), null, "neither: no number");

same(setBy(mac), "Memory is busier than CPU", "what sets it");
same(setBy({ ...mac, cpu: 91 }), "CPU is busier than memory", "the other way");
same(setBy({ ...mac, cpu: 78 }), "CPU and memory are level", "a tie");
same(setBy({ ...mac, cpu: null }), "Memory only: CPU isn't measured", "one alone says so");
same(setBy({ ...mac, mem_total: 0 }), "CPU only: memory isn't measured", "and the other alone");

same([74, 75, 89, 90].map((n) => level("busy", n)), ["", "warn", "warn", "err"], "CPU, memory and busy: 75 and 90");
same([84, 85, 95].map((n) => level("disk", n)), ["", "warn", "err"], "disk: 85 and 95");
same([79, 80, 92].map((n) => level("temp", n)), ["", "warn", "err"], "temperature: 80 and 92");
same(level("temp", null), "", "no reading, no colour");

// What a machine's reads come to, by whether it answers.
same(reading("online", mac, false).kind, "vitals", "numbers");
same(reading("online", mac, true).kind, "vitals", "a failed refresh keeps the last ones");
same(reading("offline", mac, false).kind, "offline", "not answering: its old numbers go");
same(reading("removed", mac, false).kind, "removed", "removed there");
same(reading("online", undefined, false).kind, "wait", "the first read is on its way");
same(reading("unknown", undefined, false).kind, "wait", "nobody asked it yet");
same(reading("online", undefined, true).kind, "none", "it refused the first read");
same(reading("online", { ...mac, available: false, cpu: 0, mem_total: 0 }, false).kind, "none", "an older one without psutil");

const at = (name: string, cpu: number, mem_pct: number) => ({ name, got: reading("online", { ...mac, cpu, mem_pct }, false) });
same(roomiest([at("a", 38, 78), at("b", 6, 12), at("c", 91, 61)]), { name: "b", free: 88 }, "the one with the most room");
same(roomiest([at("a", 38, 78), { name: "b", got: reading("offline", mac, false) }]), null, "one machine with numbers: nothing to compare");
const part = (name: string, v: Partial<Vitals>) => ({ name, got: reading("online", { ...mac, ...v }, false) });
same(roomiest([at("a", 20, 25), at("b", 30, 40), part("old", { cpu: 0, mem_pct: 60, temp: undefined })]), { name: "a", free: 75 }, "one with no CPU reading that looks fuller changes nothing");
same(roomiest([at("a", 20, 25), at("b", 30, 40), part("old", { cpu: 0, mem_pct: 19, temp: undefined })]), null, "one that looks freer is not named, and nobody is over it");
same(roomiest([at("a", 20, 25), at("b", 30, 40), part("c", { cpu: 5, mem_total: 0 })]), null, "the same with no memory reading");
same(roomiest([at("a", 20, 25), part("old", { cpu: 0, mem_pct: 60, temp: undefined })]), null, "one whole machine: nothing to compare");
same(roomiest([at("a", 20, 20), at("b", 20, 20)]), null, "a tie names nobody");

same([amount(23), amount(14.06), amount(1536), amount(0.4)], ["23 GB", "14.1 GB", "1.5 TB", "0.4 GB"], "sizes");
same([tempText(51), tempText(null), tempText(undefined)], ["51 °C", "No sensor", "Not sent"], "no sensor, or an older Mystical that doesn't say");
same([memText(mac), memText({ ...mac, mem_used: 512.3, mem_total: 1536 })], ["14.1 / 18 GB", "0.5 / 1.5 TB"], "memory in one unit");
