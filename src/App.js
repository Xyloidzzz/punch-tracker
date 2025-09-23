import React, { useEffect, useMemo, useRef, useState } from "react";

/**
 * Punch Tracker v4
 * - Times stored & shown as "h:mm AM/PM"
 * - Pretty dates: "September 23rd, 2025"
 * - Days Off (no punching allowed) — counts excluded from suggestions
 * - NEW: Days Complete (you *can* punch, but predictions ignore those days)
 * - JSON persistence (File System Access API) + localStorage/download fallback
 */

const DAYS = [
  { key: "Mon", full: "Monday" },
  { key: "Tue", full: "Tuesday" },
  { key: "Wed", full: "Wednesday" },
  { key: "Thu", full: "Thursday" },
  { key: "Fri", full: "Friday" },
  { key: "Sat", full: "Saturday" },
  { key: "Sun", full: "Sunday" },
];

const DEFAULT_TARGET_HOURS = 40;
const STORAGE_KEY = "puncher:data:v4"; // bumped for daysComplete

// ---------- Date helpers ----------
function mondayStart(date = new Date()) {
  const d = new Date(date);
  const day = d.getDay(); // 0..6 (Sun..Sat)
  const diff = (day === 0 ? -6 : 1) - day; // to Monday
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + diff);
  return d;
}
function addDays(date, days) {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}
function ordinal(n) {
  const v = n % 100;
  if (v >= 11 && v <= 13) return `${n}th`;
  const last = n % 10;
  if (last === 1) return `${n}st`;
  if (last === 2) return `${n}nd`;
  if (last === 3) return `${n}rd`;
  return `${n}th`;
}
function formatPrettyDate(date) {
  const month = date.toLocaleString("en-US", { month: "long" });
  return `${month} ${ordinal(date.getDate())}, ${date.getFullYear()}`;
}
function formatISODate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

// ---------- Time helpers (am/pm) ----------
function parseTimeToMinutes(str) {
  if (!str) return 0;
  const s = String(str).trim().toUpperCase();

  // "h:mm AM/PM"
  const ampm = s.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (ampm) {
    let h = Number(ampm[1]);
    const m = Number(ampm[2]);
    const mer = ampm[3];
    if (h === 12) h = 0; // 12:xx AM -> 0:xx
    let minutes = h * 60 + m;
    if (mer === "PM") minutes += 12 * 60;
    return minutes;
  }

  // Back-compat: "HH:MM" 24h
  const hhmm = s.match(/^(\d{2}):(\d{2})$/);
  if (hhmm) {
    const h = Number(hhmm[1]);
    const m = Number(hhmm[2]);
    return h * 60 + m;
  }

  return 0;
}
function minutesToAmPm(total) {
  const minutesInDay = 24 * 60;
  const normalized = ((total % minutesInDay) + minutesInDay) % minutesInDay;
  let h24 = Math.floor(normalized / 60);
  const m = normalized % 60;
  const mer = h24 >= 12 ? "PM" : "AM";
  let h12 = h24 % 12;
  if (h12 === 0) h12 = 12;
  return `${h12}:${String(m).padStart(2, "0")} ${mer}`;
}
function minutesToAmPmWithOffset(total) {
  const minutesInDay = 24 * 60;
  const daysOffset = Math.floor(total / minutesInDay);
  const label = minutesToAmPm(total);
  if (daysOffset === 0) return label;
  return `${label} (+${daysOffset}d)`;
}
function mmToHrsMins(m) {
  const h = Math.floor(m / 60);
  const min = m % 60;
  return `${h}h ${String(min).padStart(2, "0")}m`;
}

// ---------- JSON schema v4 ----------
/**
 * {
 *   "version": 4,
 *   "weeks": [{
 *      "weekStart": "YYYY-MM-DD",
 *      "targetHours": 40,
 *      "daysOff": ["Sat","Sun"],
 *      "daysComplete": ["Mon","Tue"],  // NEW
 *      "days": { "Mon": ["9:00 AM","12:00 PM","1:00 PM","5:30 PM"], ... }
 *   }]
 * }
 */
const emptyWeek = (weekStartISO, targetHours = DEFAULT_TARGET_HOURS) => ({
  weekStart: weekStartISO,
  targetHours,
  daysOff: [],
  daysComplete: [],
  days: DAYS.reduce((acc, d) => {
    acc[d.key] = [];
    return acc;
  }, {}),
});

const supportsFS =
  typeof window !== "undefined" &&
  ("showOpenFilePicker" in window || "showSaveFilePicker" in window);

export default function App() {
  // File/data
  const [fileHandle, setFileHandle] = useState(null);
  const [fileName, setFileName] = useState("");
  const [data, setData] = useState({ version: 4, weeks: [] });

  // Current-week UI
  const [weeklyTarget, setWeeklyTarget] = useState(DEFAULT_TARGET_HOURS);
  const [punches, setPunches] = useState(() =>
    DAYS.reduce((acc, d) => ((acc[d.key] = []), acc), {})
  ); // arrays of "h:mm AM/PM"
  const [daysOff, setDaysOff] = useState([]);        // ["Sat","Sun"]
  const [daysComplete, setDaysComplete] = useState([]); // ["Mon","Tue"]

  const weekStart = useMemo(() => mondayStart(new Date()), []);
  const weekStartISO = useMemo(() => formatISODate(weekStart), [weekStart]);

  // Ensure current week in data
  useEffect(() => {
    setData((prev) => {
      const exists = prev.weeks.some((w) => w.weekStart === weekStartISO);
      if (exists) return prev;
      return { ...prev, weeks: [emptyWeek(weekStartISO, weeklyTarget), ...prev.weeks] };
    });
  }, [weekStartISO]); // eslint-disable-line

  // Hydrate UI from data
  useEffect(() => {
    const week = data.weeks.find((w) => w.weekStart === weekStartISO);
    if (week) {
      setWeeklyTarget(week.targetHours ?? DEFAULT_TARGET_HOURS);
      setDaysOff(Array.isArray(week.daysOff) ? [...week.daysOff] : []);
      setDaysComplete(Array.isArray(week.daysComplete) ? [...week.daysComplete] : []);
      setPunches(
        DAYS.reduce((acc, d) => {
          const arr = Array.isArray(week.days?.[d.key]) ? [...week.days[d.key]] : [];
          acc[d.key] = arr.map(toAmPmIfNeeded); // ensure am/pm
          return acc;
        }, {})
      );
    }
  }, [data, weekStartISO]);

  // Fallback boot (no FS API)
  useEffect(() => {
    if (supportsFS) return;
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        const normalized = normalizeToV4(parsed, weekStartISO);
        setData(normalized);
      } catch { /* ignore */ }
    } else {
      setData({ version: 4, weeks: [emptyWeek(weekStartISO)] });
    }
  }, []); // eslint-disable-line

  // Persist to localStorage in fallback
  useEffect(() => {
    if (!supportsFS) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data, null, 2));
    }
  }, [data]);

  // --- Computations (respect off + complete)
  const todayKey = useMemo(() => {
    const day = new Date().getDay(); // 0..6
    const idx = day === 0 ? 6 : day - 1;
    return DAYS[idx].key;
  }, []);

  const isOff = (key) => daysOff.includes(key);
  const isComplete = (key) => daysComplete.includes(key);

  function dayMinutesFor(key, arr) {
    if (isOff(key)) return 0; // off days contribute 0
    let m = 0;
    for (let i = 0; i < arr.length; i += 2) {
      const a = arr[i];
      const b = arr[i + 1];
      if (!a || !b) continue;
      let diff = parseTimeToMinutes(b) - parseTimeToMinutes(a);
      if (diff < 0) diff += 24 * 60; // cross-midnight
      m += diff;
    }
    return m;
  }

  const totalMinutesThisWeek = useMemo(() => {
    let total = 0;
    for (const d of DAYS) {
      total += dayMinutesFor(d.key, punches[d.key]);
    }
    return total;
  }, [punches, daysOff]);

  const remainingMinutes = Math.max(
    Math.round((weeklyTarget || 0) * 60 - totalMinutesThisWeek),
    0
  );

  // Remaining *workable* days (not off, not complete)
  function countRemainingWorkdays(includeToday) {
    const startIdx = DAYS.findIndex((d) => d.key === todayKey);
    let count = 0;
    for (let i = startIdx + (includeToday ? 0 : 1); i < DAYS.length; i++) {
      const key = DAYS[i].key;
      if (!isOff(key) && !isComplete(key)) count++;
    }
    return count;
  }

  // --- Suggestions (am/pm + off + complete)
  const suggestion = useMemo(() => {
    if (remainingMinutes === 0) {
      return { title: "You're done for the week 🎉", detail: "" };
    }

    const todayIsOff = isOff(todayKey);
    const todayIsComplete = isComplete(todayKey);
    const todayArr = punches[todayKey] || [];
    const isPunchedIn = todayArr.length % 2 === 1;
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();

    const remainingWorkdaysInclToday = countRemainingWorkdays(true);
    const remainingWorkdaysExclToday = countRemainingWorkdays(false);

    // If there are no workable days left at all
    if (remainingWorkdaysInclToday === 0) {
      return {
        title: "No working days left",
        detail:
          `You still have ${mmToHrsMins(remainingMinutes)} remaining, ` +
          `but all remaining days are off or marked complete. Unmark a day to meet your target.`,
      };
    }

    // Today is OFF
    if (todayIsOff) {
      if (remainingWorkdaysExclToday === 0) {
        return {
          title: "Today is off",
          detail:
            `You have ${mmToHrsMins(remainingMinutes)} remaining, ` +
            `but there are no workable days left after today.`,
        };
      }
      const perDay = Math.ceil(remainingMinutes / remainingWorkdaysExclToday);
      return {
        title: "Today is off",
        detail:
          `You have ${mmToHrsMins(remainingMinutes)} remaining. ` +
          `Spread across ${remainingWorkdaysExclToday} day(s) ≈ ${mmToHrsMins(perDay)} per day.`,
      };
    }

    // Today is COMPLETE (predictions ignore today) — but punching is still allowed
    if (todayIsComplete) {
      if (remainingWorkdaysExclToday === 0) {
        return {
          title: "Today marked complete",
          detail:
            `You have ${mmToHrsMins(remainingMinutes)} remaining, ` +
            `but there are no workable days left after today. Unmark a day to allocate time.`,
        };
      }
      const perDay = Math.ceil(remainingMinutes / remainingWorkdaysExclToday);
      // If they are somehow punched in while marked complete, give a gentle hint
      if (isPunchedIn) {
        const lastIn = todayArr[todayArr.length - 1];
        const outAt = parseTimeToMinutes(lastIn) + remainingMinutes;
        return {
          title: "Today marked complete",
          detail:
            `Predictions ignore today. Spread remaining across ${remainingWorkdaysExclToday} day(s) ≈ ${mmToHrsMins(perDay)} per day. ` +
            `You're currently punched in — if you wanted to finish the entire week today, you'd clock out around ${minutesToAmPmWithOffset(outAt)} (or unmark "complete").`,
        };
      }
      return {
        title: "Today marked complete",
        detail:
          `Predictions ignore today. Spread remaining across ${remainingWorkdaysExclToday} day(s) ≈ ${mmToHrsMins(perDay)} per day.`,
      };
    }

    // Today is a workable day
    if (isPunchedIn) {
      const lastIn = todayArr[todayArr.length - 1];
      const outAt = parseTimeToMinutes(lastIn) + remainingMinutes;
      const perDay = Math.ceil(remainingMinutes / remainingWorkdaysInclToday);
      return {
        title: "Current shift",
        detail:
          `Clock out at ${minutesToAmPmWithOffset(outAt)} to finish the week today. ` +
          `Or split across ${remainingWorkdaysInclToday} day(s) ≈ ${mmToHrsMins(perDay)} per day.`,
      };
    } else {
      const perDay = Math.ceil(remainingMinutes / remainingWorkdaysInclToday);
      return {
        title: "Plan today",
        detail:
          `You have ${mmToHrsMins(remainingMinutes)} remaining across ` +
          `${remainingWorkdaysInclToday} workable day(s) ≈ ${mmToHrsMins(perDay)} per day. ` +
          `If you start now, clock out around ${minutesToAmPm(nowMin + perDay)}.`,
      };
    }
  }, [remainingMinutes, punches, daysOff, daysComplete, todayKey]);

  // --- Mutations
  const addPunch = (dayKey, timeAmPm) => {
    if (isOff(dayKey)) return; // off day still blocks punching
    if (!/^\d{1,2}:\d{2}\s*(AM|PM)$/i.test(timeAmPm)) return;
    setPunches((prev) => ({ ...prev, [dayKey]: [...prev[dayKey], normalizeAmPm(timeAmPm)] }));
  };
  const addPunchNow = (dayKey) => {
    if (isOff(dayKey)) return;
    const now = new Date();
    const label = minutesToAmPm(now.getHours() * 60 + now.getMinutes());
    addPunch(dayKey, label);
  };
  const removeLastPunch = (dayKey) => {
    setPunches((prev) => {
      const next = { ...prev };
      next[dayKey] = next[dayKey].slice(0, -1);
      return next;
    });
  };
  const toggleDayOff = (key) => {
    setDaysOff((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };
  const toggleDayComplete = (key) => {
    setDaysComplete((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };

  // --- Stage current week into data object
  const upsertCurrentWeekIntoData = (base) => {
    const idx = base.weeks.findIndex((w) => w.weekStart === weekStartISO);
    const weekObj = {
      weekStart: weekStartISO,
      targetHours: Number(weeklyTarget) || 0,
      daysOff: [...daysOff],
      daysComplete: [...daysComplete],
      days: DAYS.reduce((acc, d) => {
        acc[d.key] = (punches[d.key] || []).map(normalizeAmPm);
        return acc;
      }, {}),
    };
    if (idx === -1) return { ...base, weeks: [weekObj, ...base.weeks] };
    const weeks = [...base.weeks];
    weeks[idx] = weekObj;
    return { ...base, weeks };
  };

  // --- File System Access API
  async function verifyPermission(handle, withWrite = false) {
    if (!handle) return false;
    const opts = { mode: withWrite ? "readwrite" : "read" };
    if ((await handle.queryPermission(opts)) === "granted") return true;
    if ((await handle.requestPermission(opts)) === "granted") return true;
    return false;
  }
  async function onOpenFile() {
    try {
      const [handle] = await window.showOpenFilePicker({
        multiple: false,
        types: [{ description: "JSON", accept: { "application/json": [".json"] } }],
      });
      if (!(await verifyPermission(handle, true))) return;
      const file = await handle.getFile();
      const text = await file.text();
      const parsed = JSON.parse(text || "{}");
      const normalized = normalizeToV4(parsed, weekStartISO);
      setFileHandle(handle);
      setFileName(file.name);
      setData(normalized);
    } catch (e) { /* cancelled */ }
  }
  async function onCreateFile() {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: `punches-${weekStartISO}.json`,
        types: [{ description: "JSON", accept: { "application/json": [".json"] } }],
      });
      if (!(await verifyPermission(handle, true))) return;
      const initial = { version: 4, weeks: [emptyWeek(weekStartISO)] };
      const next = upsertCurrentWeekIntoData(initial);
      const writable = await handle.createWritable();
      await writable.write(JSON.stringify(next, null, 2));
      await writable.close();
      setFileHandle(handle);
      setFileName(handle.name || "punches.json");
      setData(next);
    } catch (e) { /* cancelled */ }
  }
  async function onSaveToFile() {
    try {
      if (!fileHandle) return onCreateFile();
      if (!(await verifyPermission(fileHandle, true))) return;
      const next = upsertCurrentWeekIntoData(data);
      const writable = await fileHandle.createWritable();
      await writable.write(JSON.stringify(next, null, 2));
      await writable.close();
      setData(next);
    } catch (e) { /* ignore */ }
  }

  // --- Fallback import/export
  const fileInputRef = useRef(null);
  const onClickImport = () => fileInputRef.current?.click();
  function onImportSelected(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || "{}"));
        const normalized = normalizeToV4(parsed, weekStartISO);
        setData(normalized);
      } catch {
        alert("Invalid JSON file.");
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  }
  function onDownloadJSON() {
    const next = upsertCurrentWeekIntoData(data);
    const blob = new Blob([JSON.stringify(next, null, 2)], {
      type: "application/json",
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `punches-${weekStartISO}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  // --- Upgrade & normalization to v4
  function toAmPmIfNeeded(s) {
    if (/^\d{1,2}:\d{2}\s*(AM|PM)$/i.test(s)) return normalizeAmPm(s);
    const m = String(s).match(/^(\d{2}):(\d{2})$/);
    if (m) return minutesToAmPm(Number(m[1]) * 60 + Number(m[2]));
    return minutesToAmPm(parseTimeToMinutes(String(s)));
  }
  function normalizeAmPm(s) {
    const m = String(s).trim().toUpperCase().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/);
    if (!m) return s;
    let h = Number(m[1]);
    const min = m[2];
    const mer = m[3];
    if (h < 1) h = 12;
    if (h > 12) h = ((h - 1) % 12) + 1;
    return `${h}:${min} ${mer}`;
  }
  function normalizeToV4(parsed, currentWeekISO) {
    const base = parsed && typeof parsed === "object" ? parsed : {};
    const weeks = Array.isArray(base.weeks) ? base.weeks : [];
    const mapped = weeks.map((w) => {
      const days = w.days || {};
      const newDays = {};
      for (const d of DAYS) {
        const arr = Array.isArray(days[d.key]) ? days[d.key] : [];
        newDays[d.key] = arr.map(toAmPmIfNeeded);
      }
      return {
        weekStart: w.weekStart,
        targetHours: w.targetHours ?? DEFAULT_TARGET_HOURS,
        daysOff: Array.isArray(w.daysOff) ? w.daysOff : [],
        daysComplete: Array.isArray(w.daysComplete) ? w.daysComplete : [],
        days: newDays,
      };
    });
    if (!mapped.some((w) => w.weekStart === currentWeekISO)) {
      mapped.unshift(emptyWeek(currentWeekISO));
    }
    return { version: 4, weeks: mapped };
  }

  // ---------- UI ----------
  const weekEnd = useMemo(() => addDays(weekStart, 6), [weekStart]);

  return (
    <div style={{ fontFamily: "Inter, system-ui, Arial, sans-serif", padding: 20, maxWidth: 1100, margin: "0 auto" }}>
      <header style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <h1 style={{ margin: 0 }}>🕒 Punch Tracker</h1>
        <span style={{ opacity: 0.8 }}>
          Week: <b>{formatPrettyDate(weekStart)}</b> → <b>{formatPrettyDate(weekEnd)}</b>
        </span>
      </header>

      {/* Persistence */}
      <section style={box}>
        <b>Data file:</b>
        {supportsFS ? (
          <>
            <button onClick={onOpenFile}>Open JSON…</button>
            <button onClick={onCreateFile}>Create JSON…</button>
            <button onClick={onSaveToFile}>💾 Save</button>
            {fileName ? <span style={{ opacity: 0.7 }}>Active: {fileName}</span> : <span style={{ opacity: 0.5 }}>(no file selected)</span>}
          </>
        ) : (
          <>
            <input ref={fileInputRef} type="file" accept="application/json" onChange={onImportSelected} style={{ display: "none" }} />
            <button onClick={onClickImport}>Import JSON…</button>
            <button onClick={onDownloadJSON}>Download JSON</button>
            <span style={{ opacity: 0.7 }}>(browser fallback using localStorage)</span>
          </>
        )}
      </section>

      {/* Target & Toggles */}
      <section style={box}>
        <label>
          Weekly target hours:{" "}
          <input
            type="number"
            min={0}
            step={0.25}
            value={weeklyTarget}
            onChange={(e) => setWeeklyTarget(Number(e.target.value))}
            style={{ width: 100 }}
          />
        </label>
        <button onClick={() => setData((prev) => upsertCurrentWeekIntoData(prev))} title="Stage changes into data (Save to write file)">
          Apply to week
        </button>
        <div style={{ flexBasis: "100%" }} />
        <div>
          <div style={{ fontWeight: 600, marginTop: 6 }}>Days off this week:</div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
            {DAYS.map((d) => (
              <label key={d.key} style={pill(daysOff.includes(d.key), "#e00")}>
                <input
                  type="checkbox"
                  checked={daysOff.includes(d.key)}
                  onChange={() => toggleDayOff(d.key)}
                  style={{ marginRight: 6 }}
                />
                {d.key}
              </label>
            ))}
          </div>
          <div style={{ opacity: 0.7, fontSize: 12, marginTop: 4 }}>
            Off days: punching disabled, excluded from predictions.
          </div>
        </div>
        <div>
          <div style={{ fontWeight: 600, marginTop: 6 }}>Days complete (prediction only):</div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
            {DAYS.map((d) => (
              <label key={d.key} style={pill(daysComplete.includes(d.key), "#2ecc71")}>
                <input
                  type="checkbox"
                  checked={daysComplete.includes(d.key)}
                  onChange={() => toggleDayComplete(d.key)}
                  style={{ marginRight: 6 }}
                />
                {d.key}
              </label>
            ))}
          </div>
          <div style={{ opacity: 0.7, fontSize: 12, marginTop: 4 }}>
            Complete days: predictions ignore them, but punching is still allowed.
          </div>
        </div>
      </section>

      {/* Days grid */}
      <section style={{ marginTop: 16 }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(270px, 1fr))", gap: 12 }}>
          {DAYS.map((d, idx) => {
            const arr = punches[d.key];
            const total = dayMinutesFor(d.key, arr);
            const off = isOff(d.key);
            const complete = isComplete(d.key);
            const dateForDay = addDays(weekStart, idx);

            const bg = off
              ? "rgba(255,0,0,0.06)"
              : complete
              ? "rgba(46, 204, 113, 0.08)" // green-ish
              : d.key === todayKey
              ? "rgba(46,170,220,0.06)"
              : "white";

            return (
              <div
                key={d.key}
                style={{
                  border: "1px solid #e5e5e5",
                  borderRadius: 8,
                  padding: 12,
                  background: bg,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                  <strong>
                    {d.full} {d.key === todayKey ? "• Today" : ""}
                    {off ? " • OFF" : complete ? " • COMPLETE" : ""}
                  </strong>
                  <span style={{ opacity: 0.7 }}>{mmToHrsMins(total)}</span>
                </div>
                <div style={{ fontSize: 12, opacity: 0.8, marginBottom: 8 }}>{formatPrettyDate(dateForDay)}</div>

                <div style={{ display: "flex", gap: 16, flexWrap: "wrap", marginBottom: 8 }}>
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <input type="checkbox" checked={off} onChange={() => toggleDayOff(d.key)} />
                    Off this day
                  </label>
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <input type="checkbox" checked={complete} onChange={() => toggleDayComplete(d.key)} />
                    Mark complete (prediction)
                  </label>
                </div>

                <ul style={{ listStyle: "none", padding: 0, margin: "8px 0" }}>
                  {off && <li style={{ opacity: 0.6 }}>Off — punches disabled</li>}
                  {!off && arr.length === 0 && <li style={{ opacity: 0.6 }}>No punches yet</li>}
                  {!off &&
                    arr.map((t, i) => (
                      <li
                        key={i}
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                          background: i % 2 === 0 ? "#fafafa" : "transparent",
                          padding: "2px 6px",
                          borderRadius: 4,
                        }}
                      >
                        <span>{i % 2 === 0 ? "In " : "Out"}</span>
                        <span>{t}</span>
                      </li>
                    ))}
                </ul>

                {!off && (
                  <PunchAdderAmPm
                    onAdd={(time) => addPunch(d.key, time)}
                    onAddNow={() => addPunchNow(d.key)}
                    onUndo={() => removeLastPunch(d.key)}
                  />
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Summary + Suggestions */}
      <section style={{ ...box, display: "grid", gridTemplateColumns: "1fr 2fr", gap: 12 }}>
        <div>
          <h3 style={{ margin: "4px 0" }}>Summary</h3>
          <div>Worked: <b>{mmToHrsMins(totalMinutesThisWeek)}</b></div>
          <div>Remaining: <b>{mmToHrsMins(remainingMinutes)}</b></div>
          <div>Days off: <b>{daysOff.length}</b></div>
          <div>Days complete: <b>{daysComplete.length}</b></div>
        </div>
        <div>
          <h3 style={{ margin: "4px 0" }}>Suggestion</h3>
          <div style={{ fontWeight: 600 }}>{suggestion.title}</div>
          <div style={{ opacity: 0.9 }}>{suggestion.detail}</div>
        </div>
      </section>

      {/* Save footer */}
      <footer style={{ marginTop: 16, display: "flex", gap: 8, flexWrap: "wrap" }}>
        {supportsFS ? (
          <button onClick={onSaveToFile}>💾 Save to JSON</button>
        ) : (
          <button onClick={onDownloadJSON}>⬇️ Download JSON</button>
        )}
        <button onClick={() => setData((prev) => upsertCurrentWeekIntoData(prev))} title="Stage current week into data (Save to write file)">
          Stage week (no file write)
        </button>
        <span style={{ opacity: 0.6 }}>
          New weeks auto-added (Monday start).
        </span>
      </footer>
    </div>
  );
}

// --------- AM/PM punch input ----------
function PunchAdderAmPm({ onAdd, onAddNow, onUndo }) {
  const [hour, setHour] = useState("");
  const [minute, setMinute] = useState("");
  const [meridiem, setMeridiem] = useState("AM");

  function pad2(n) {
    return String(Math.max(0, Math.min(59, Number(n) || 0))).padStart(2, "0");
  }

  function add() {
    const hNum = Number(hour);
    if (!hNum || hNum < 1 || hNum > 12) return;
    const mm = pad2(minute);
    onAdd(`${hNum}:${mm} ${meridiem}`);
    setHour("");
    setMinute("");
    setMeridiem("AM");
  }

  function useNow() {
    const now = new Date();
    let h = now.getHours();
    const m = String(now.getMinutes()).padStart(2, "0");
    const mer = h >= 12 ? "PM" : "AM";
    h = h % 12;
    if (h === 0) h = 12;
    setHour(String(h));
    setMinute(m);
    setMeridiem(mer);
  }

  return (
    <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
      <input
        type="number"
        min={1}
        max={12}
        placeholder="hh"
        value={hour}
        onChange={(e) => setHour(e.target.value)}
        style={{ width: 60 }}
      />
      :
      <input
        type="number"
        min={0}
        max={59}
        placeholder="mm"
        value={minute}
        onChange={(e) => setMinute(e.target.value)}
        style={{ width: 60 }}
      />
      <select value={meridiem} onChange={(e) => setMeridiem(e.target.value)} style={{ width: 72 }}>
        <option>AM</option>
        <option>PM</option>
      </select>
      <button onClick={add}>➕ Add</button>
      <button onClick={onAddNow}>⚡ Add Now</button>
      <button onClick={useNow} title="Prefill fields with current time">⏱️ Use now</button>
      <button onClick={onUndo}>↩️ Undo last</button>
    </div>
  );
}

// --- tiny style helpers
const box = {
  marginTop: 12,
  padding: 12,
  border: "1px solid #e5e5e5",
  borderRadius: 8,
  display: "flex",
  gap: 12,
  alignItems: "center",
  flexWrap: "wrap",
};
const pill = (active, colorHex) => ({
  border: "1px solid " + (active ? colorHex : "#ccc"),
  padding: "4px 8px",
  borderRadius: 999,
  background: active ? `${hexToRgba(colorHex, 0.08)}` : "white",
  cursor: "pointer",
});
function hexToRgba(hex, a) {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.substring(0, 2), 16);
  const g = parseInt(clean.substring(2, 4), 16);
  const b = parseInt(clean.substring(4, 6), 16);
  return `rgba(${r},${g},${b},${a})`;
}
