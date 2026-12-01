// Phase 2, Stage C — server-side reference range selection and result flagging.
//
// Clinical-safety rules (no invented clinical content):
//   * The ONLY source of a reference range is the lab's own configuration (TestDefinition.normalValues,
//     either on a parameter or on a single-parameter test). The client's normalRange/status are ignored.
//   * A range applies only if the patient's sex AND age fall inside it. There is no "closest band" or
//     "widest band" fallback: if nothing applies, the result is NOT EVALUATED and no range is printed.
//   * If two equally specific ranges apply and disagree, the result is NOT EVALUATED (ambiguous config).
//   * Numeric flags: below lower → 'low', above upper → 'high', otherwise 'normal' (bounds inclusive).
//     There are no "critical" thresholds — critical limits must be configured by the lab (not supported yet).
//   * Text ranges: a result equal to one of the configured normal texts → 'normal', otherwise 'abnormal'.
//     Free-text (Paragraph) parameters are never auto-flagged.
//   * No result entered → 'pending'.

const FLAGS = Object.freeze({
  PENDING: 'pending', NORMAL: 'normal', LOW: 'low', HIGH: 'high', ABNORMAL: 'abnormal', NOT_EVALUATED: 'not_evaluated',
});

const DAY = 1; const MONTH = 30; const YEAR = 365;

function unitToDays(unitRaw) {
  const u = String(unitRaw || '').trim().toLowerCase();
  if (!u) return null;
  if (/^d(ay|ays)?$/.test(u)) return DAY;
  if (/^(m|mo|mos|mon|mons|mth|mths|month|months)$/.test(u)) return MONTH;
  if (/^(y|yr|yrs|year|years)$/.test(u)) return YEAR;
  return null;
}

/** "14 Years" / "6 M" / "10" (+ default unit) → days. Returns null when it cannot be parsed. */
function ageToDays(value, defaultUnit) {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  if (!s) return null;
  const m = /^([0-9]*\.?[0-9]+)\s*([a-zA-Z]*)\.?$/.exec(s);
  if (!m) return null;
  const n = parseFloat(m[1]);
  if (!Number.isFinite(n)) return null;
  const mult = m[2] ? unitToDays(m[2]) : unitToDays(defaultUnit);
  if (mult === null) return null;
  return n * mult;
}

/** Patient age in days from the report snapshot (age + ageIn). Null when unknown/unparseable. */
function patientAgeDays(patient) {
  const p = patient || {};
  // Registration screens store age as a number and the unit separately ("Years" is the screen default).
  return ageToDays(p.age, p.ageIn || p.ageUnit || 'Years');
}

function normSex(g) {
  const s = String(g || '').trim().toLowerCase();
  if (s === 'm' || s === 'male') return 'male';
  if (s === 'f' || s === 'female') return 'female';
  if (!s) return '';
  return s; // other / unknown values never match a sex-specific range
}

/** Age bounds of a configured normal value, in days. Empty bound = open. Invalid bound → null (unusable). */
function ageBounds(nv) {
  const minRaw = String(nv?.minAge ?? '').trim();
  const maxRaw = String(nv?.maxAge ?? '').trim();
  // Legacy form: a whole band packed into minAge, e.g. "1-10 Days"
  const packed = /^([0-9]*\.?[0-9]+)\s*-\s*([0-9]*\.?[0-9]+)\s*([a-zA-Z]+)$/.exec(minRaw);
  if (packed && !maxRaw) {
    const mult = unitToDays(packed[3]);
    if (mult === null) return null;
    return { min: parseFloat(packed[1]) * mult, max: parseFloat(packed[2]) * mult };
  }
  const unit = nv?.ageUnit || nv?.minAgeUnit;
  const min = minRaw ? ageToDays(minRaw, unit) : -Infinity;
  const max = maxRaw ? ageToDays(maxRaw, nv?.ageUnit || nv?.maxAgeUnit) : Infinity;
  if (min === null || max === null) return null;
  return { min, max };
}

function sameRange(a, b) {
  return String(a.type || '') === String(b.type || '')
    && String(a.lowerValue ?? '').trim() === String(b.lowerValue ?? '').trim()
    && String(a.upperValue ?? '').trim() === String(b.upperValue ?? '').trim()
    && String(a.textValue ?? '').trim().toLowerCase() === String(b.textValue ?? '').trim().toLowerCase();
}

/**
 * Pick the configured normal value that applies to this patient.
 * @returns {{ nv: object|null, reason: 'configured'|'no_range_configured'|'no_matching_range'|'ambiguous'|'patient_age_unknown' }}
 */
function selectNormalValue(normalValues, patient) {
  const list = Array.isArray(normalValues) ? normalValues.filter(Boolean) : [];
  if (list.length === 0) return { nv: null, reason: 'no_range_configured' };
  const sex = normSex(patient?.gender);
  const age = patientAgeDays(patient);

  const candidates = [];
  let ageNeeded = false;
  for (const nv of list) {
    const g = normSex(nv.gender) || 'any';
    if (g !== 'any' && g !== sex) continue;
    const b = ageBounds(nv);
    if (!b) continue; // unparseable age band: never applied
    const open = b.min === -Infinity && b.max === Infinity;
    if (!open) {
      if (age === null) { ageNeeded = true; continue; }
      if (age < b.min || age > b.max) continue;
    }
    candidates.push({ nv, sexExact: g !== 'any', width: b.max - b.min });
  }
  if (candidates.length === 0) return { nv: null, reason: ageNeeded ? 'patient_age_unknown' : 'no_matching_range' };

  // Most specific first: sex-specific before "Any", then the narrowest age band.
  candidates.sort((a, b) => (Number(b.sexExact) - Number(a.sexExact)) || (a.width - b.width));
  const best = candidates[0];
  const tie = candidates.filter((c) => c.sexExact === best.sexExact && c.width === best.width);
  if (tie.some((c) => !sameRange(c.nv, best.nv))) return { nv: null, reason: 'ambiguous' };
  return { nv: best.nv, reason: 'configured' };
}

function num(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim().replace(/,/g, '');
  if (!/^[-+]?[0-9]*\.?[0-9]+$/.test(s)) return null;
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : null;
}

function displayRange(nv) {
  if (!nv) return '';
  if (nv.displayInReport && String(nv.displayInReport).trim()) return String(nv.displayInReport).trim();
  if (nv.type === 'Text') return String(nv.textValue || '').trim();
  const lo = String(nv.lowerValue ?? '').trim(); const hi = String(nv.upperValue ?? '').trim();
  if (lo && hi) return `${lo} - ${hi}`;
  if (lo) return `>= ${lo}`;
  if (hi) return `<= ${hi}`;
  return '';
}

function hasResult(r) { return !(r === null || r === undefined || String(r).trim() === ''); }

/**
 * Evaluate one result against the applicable configured range.
 * @param result     the entered value
 * @param def        configured parameter/test definition ({ normalValues, inputType })
 * @param patient    report patient snapshot ({ age, ageIn, gender })
 */
function evaluate(result, def, patient) {
  const { nv, reason } = selectNormalValue(def?.normalValues, patient);
  const out = { flag: FLAGS.PENDING, normalRange: displayRange(nv), rangeSource: reason,
    lowerValue: nv ? String(nv.lowerValue ?? '') : '', upperValue: nv ? String(nv.upperValue ?? '') : '',
    textValue: nv ? String(nv.textValue ?? '') : '', normalRemark: nv ? String(nv.remark ?? '') : '' };
  if (!hasResult(result)) return out;
  if (!nv) { out.flag = FLAGS.NOT_EVALUATED; return out; }
  if (String(def?.inputType || '') === 'Paragraph') { out.flag = FLAGS.NOT_EVALUATED; return out; }

  if (nv.type === 'Text') {
    const normals = String(nv.textValue || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
    if (normals.length === 0) { out.flag = FLAGS.NOT_EVALUATED; return out; }
    out.flag = normals.includes(String(result).trim().toLowerCase()) ? FLAGS.NORMAL : FLAGS.ABNORMAL;
    return out;
  }
  // Numeric range
  const v = num(result); const lo = num(nv.lowerValue); const hi = num(nv.upperValue);
  if (v === null || (lo === null && hi === null)) { out.flag = FLAGS.NOT_EVALUATED; return out; }
  if (lo !== null && v < lo) out.flag = FLAGS.LOW;
  else if (hi !== null && v > hi) out.flag = FLAGS.HIGH;
  else out.flag = FLAGS.NORMAL;
  return out;
}

const ABNORMAL_FLAGS = new Set([FLAGS.LOW, FLAGS.HIGH, FLAGS.ABNORMAL]);

module.exports = { FLAGS, ABNORMAL_FLAGS, ageToDays, patientAgeDays, ageBounds, selectNormalValue, evaluate, displayRange, num };
