import { dbAll, dbBatch, dbGet, dbRun } from '../db.mjs';
import { getVnDateTime, getVnYearMonth } from './helpers.mjs';
import { calcNetSalesExcl, DEFAULT_VAT_RATE, loadPosReceiptsLean, loadPosSlipNetExclMap } from './posCache.mjs';

const exclTax = (v) => Math.round((Number(v) || 0) / DEFAULT_VAT_RATE);

export const DEFAULT_REVENUE_CAP_EXCL = 1_000_000_000;
export const DEFAULT_STORE_GROWTH_MIN_PCT = 110;
export const DEFAULT_BENOM_TARGET_EXCL = 400_000_000;
export const DEFAULT_TIER_35M_REWARD = 500_000;

export const TEAM_POOL_TIERS = [
  { minPct: 110, exclusive: true, label: '> 110%', enNote: 'EN italic: >120%', poolVnd: 4_000_000 },
  { minPct: 100, exclusive: false, label: '≥ 100%', enNote: 'EN italic: 111%', poolVnd: 3_000_000 },
  { minPct: 90, exclusive: false, label: '≥ 90%', enNote: 'EN italic: 101%', poolVnd: 2_000_000 },
  { minPct: 80, exclusive: false, label: '≥ 80%', enNote: 'EN italic: 100%', poolVnd: 1_000_000 },
];

export function stripAccents(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'D')
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizePersonTokens(raw) {
  const clean = stripAccents(raw);
  if (!clean) return { clean: '', tokens: [], sortedKey: '' };
  const tokens = clean
    .split(' ')
    .filter(Boolean)
    .map(tok => (tok === 'NG' ? 'NGUYEN' : tok));
  const sortedKey = [...tokens].sort().join(' ');
  return { clean, tokens, sortedKey };
}

export function prevMonthOf(ym) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym || ''));
  if (!m) return '';
  let y = Number(m[1]);
  let mo = Number(m[2]) - 1;
  if (mo < 1) {
    mo = 12;
    y -= 1;
  }
  return `${y}-${String(mo).padStart(2, '0')}`;
}

export function classifyDefaultTeamGroup(staffRow) {
  const dept = String(staffRow?.department || '').toLowerCase();
  const role = String(staffRow?.role || '').toLowerCase();
  if (
    dept.includes('sales') ||
    role.includes('sales') ||
    role.includes('cửa hàng') ||
    role.includes('store') ||
    role.includes('thu ngân') ||
    role.includes('cashier')
  ) {
    return 'STORE';
  }
  return 'BENOM_ALL';
}

export function evalReceiptTier(netSalesIncl, tier35mReward = DEFAULT_TIER_35M_REWARD) {
  const val = Number(netSalesIncl) || 0;
  const topReward = Number(tier35mReward) > 0 ? Number(tier35mReward) : DEFAULT_TIER_35M_REWARD;
  if (val >= 35_000_000) return { code: 'T4_35M', label: '≥ 35M đ', reward_vnd: topReward };
  if (val >= 25_000_000) return { code: 'T3_25M', label: '≥ 25M đ', reward_vnd: 200_000 };
  if (val >= 15_000_000) return { code: 'T2_15M', label: '≥ 15M đ', reward_vnd: 100_000 };
  if (val >= 5_000_000) return { code: 'T1_5M', label: '≥ 5M đ', reward_vnd: 50_000 };
  return { code: 'NONE', label: '< 5M đ', reward_vnd: 0 };
}

export function evalTeamPoolTier(achievementPct) {
  const pct = Number(achievementPct) || 0;
  if (pct > 110) return { code: 'P4_OVER110', label: '> 110% Target', pool_vnd: 4_000_000 };
  if (pct >= 100) return { code: 'P3_100', label: '≥ 100% Target', pool_vnd: 3_000_000 };
  if (pct >= 90) return { code: 'P2_90', label: '≥ 90% Target', pool_vnd: 2_000_000 };
  if (pct >= 80) return { code: 'P1_80', label: '≥ 80% Target', pool_vnd: 1_000_000 };
  return { code: 'P0_UNDER80', label: '< 80% Target', pool_vnd: 0 };
}

function buildStaffMatcher(bonusStaffRows) {
  const byEmpCode = new Map();
  const byAlias = new Map();
  const byClean = new Map();
  const bySortedKey = new Map();
  const tokenEntries = [];

  for (const s of bonusStaffRows) {
    byEmpCode.set(s.emp_code, s);
    if (s.pos_alias) {
      const aliasParts = String(s.pos_alias)
        .split(/[,;|]/)
        .map(p => normalizePersonTokens(p))
        .filter(p => p.clean);
      for (const ap of aliasParts) {
        byAlias.set(ap.clean, s);
        byAlias.set(ap.sortedKey, s);
      }
    }
    const norm = normalizePersonTokens(s.full_name);
    if (norm.clean) {
      byClean.set(norm.clean, s);
      bySortedKey.set(norm.sortedKey, s);
      tokenEntries.push({ staff: s, tokenSet: new Set(norm.tokens), tokenCount: norm.tokens.length });
    }
  }

  return function matchStaff(rawName) {
    const norm = normalizePersonTokens(rawName);
    if (!norm.clean) return null;

    if (byAlias.has(norm.clean)) return byAlias.get(norm.clean);
    if (byAlias.has(norm.sortedKey)) return byAlias.get(norm.sortedKey);
    if (byClean.has(norm.clean)) return byClean.get(norm.clean);
    if (bySortedKey.has(norm.sortedKey)) return bySortedKey.get(norm.sortedKey);

    // Subset token match (handles abbreviations like "NG HOANG HUY TUAN" -> "Nguyễn Huy Hoàng Tuấn")
    if (norm.tokens.length >= 3) {
      const candidates = tokenEntries.filter(entry =>
        norm.tokens.every(tok => entry.tokenSet.has(tok))
      );
      if (candidates.length === 1) return candidates[0].staff;
      if (candidates.length > 1) {
        // Prefer closest token length
        candidates.sort((a, b) => Math.abs(a.tokenCount - norm.tokens.length) - Math.abs(b.tokenCount - norm.tokens.length));
        if (
          Math.abs(candidates[0].tokenCount - norm.tokens.length) <
          Math.abs(candidates[1].tokenCount - norm.tokens.length)
        ) {
          return candidates[0].staff;
        }
      }
    }
    return null;
  };
}

export async function ensureMonthBonusRecords(salesMonth) {
  const [periodRow, existingStaff, activeStaff] = await Promise.all([
    dbGet('SELECT * FROM sales_bonus_periods WHERE sales_month = ?', [salesMonth]),
    dbAll('SELECT * FROM sales_bonus_staff WHERE sales_month = ? ORDER BY emp_code ASC', [salesMonth]),
    dbAll('SELECT emp_code, full_name, role, department, active FROM staff WHERE active = 1 ORDER BY emp_code ASC'),
  ]);

  let period = periodRow;
  if (!period) {
    const now = getVnDateTime();
    await dbRun(
      `INSERT OR IGNORE INTO sales_bonus_periods (sales_month, updated_at) VALUES (?, ?)`,
      [salesMonth, now]
    );
    period = await dbGet('SELECT * FROM sales_bonus_periods WHERE sales_month = ?', [salesMonth]);
  }

  let staffRows = existingStaff;
  if (staffRows.length === 0 && activeStaff.length > 0) {
    const now = getVnDateTime();
    const stmts = activeStaff.map(st => ({
      sql: `
        INSERT OR IGNORE INTO sales_bonus_staff (
          sales_month, emp_code, full_name, role_title, department, team_group, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `,
      args: [
        salesMonth,
        st.emp_code,
        st.full_name,
        st.role || '',
        st.department || '',
        classifyDefaultTeamGroup(st),
        now,
      ],
    }));
    await dbBatch(stmts);
    staffRows = await dbAll('SELECT * FROM sales_bonus_staff WHERE sales_month = ? ORDER BY emp_code ASC', [salesMonth]);
  }

  return { period, staffRows, activeStaff };
}

export async function syncMissingStaffForMonth(salesMonth, updatedBy = 'System') {
  const [existingRows, activeStaff] = await Promise.all([
    dbAll('SELECT emp_code FROM sales_bonus_staff WHERE sales_month = ?', [salesMonth]),
    dbAll('SELECT emp_code, full_name, role, department FROM staff WHERE active = 1 ORDER BY emp_code ASC'),
  ]);
  const have = new Set(existingRows.map(r => r.emp_code));
  const missing = activeStaff.filter(s => !have.has(s.emp_code));
  if (missing.length === 0) return 0;
  const now = getVnDateTime();
  await dbBatch(missing.map(st => ({
    sql: `
      INSERT OR IGNORE INTO sales_bonus_staff (
        sales_month, emp_code, full_name, role_title, department, team_group, updated_by, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `,
    args: [
      salesMonth,
      st.emp_code,
      st.full_name,
      st.role || '',
      st.department || '',
      classifyDefaultTeamGroup(st),
      updatedBy,
      now,
    ],
  })));
  return missing.length;
}

export async function computeMonthlySalesBonus(requestedMonth) {
  const [allReceipts, slipExclMap] = await Promise.all([
    loadPosReceiptsLean(),
    loadPosSlipNetExclMap(),
  ]);
  const monthSet = new Set();
  for (const r of allReceipts) if (r.sales_month) monthSet.add(r.sales_month);
  const availableMonths = Array.from(monthSet).sort().reverse();
  const fallbackMonth = availableMonths[0] || getVnYearMonth();
  const salesMonth = /^\d{4}-\d{2}$/.test(String(requestedMonth || ''))
    ? String(requestedMonth)
    : fallbackMonth;
  if (!availableMonths.includes(salesMonth)) {
    availableMonths.unshift(salesMonth);
    availableMonths.sort().reverse();
  }
  const prevMonth = prevMonthOf(salesMonth);

  const [
    { period, staffRows },
    l1RevRows,
    qualifyingRaw,
    transparencyRecords,
  ] = await Promise.all([
    ensureMonthBonusRecords(salesMonth),
    dbAll(
      `SELECT sales_month, SUM(net_excl) AS net_excl_total, SUM(net_incl) AS net_incl_total
       FROM layer1_monthly_sales
       WHERE sales_month IN (?, ?)
       GROUP BY sales_month`,
      [salesMonth, prevMonth]
    ),
    dbAll(
      `SELECT
         p.slip_no, p.store_code, p.pos_terminal, p.sales_date, p.sales_month, p.hour AS sales_hour,
         p.items, p.net_sales_incl, p.disc_on_total, p.disc_pct, p.sales_staff,
         p.credit, p.bank, p.cash, p.momo, p.vnpay, p.receivable,
         o.channel, o.online_platform, o.sales_care_staff, o.note AS order_note
       FROM pos_receipts p
       LEFT JOIN order_meta_overrides o ON o.slip_no = p.slip_no
       WHERE p.sales_month = ? AND p.div_type = 'Sales' AND p.net_sales_incl >= 5000000
       ORDER BY p.net_sales_incl DESC, p.sales_date DESC`,
      [salesMonth]
    ),
    dbAll(
      `SELECT * FROM sales_bonus_transparency WHERE sales_month = ? ORDER BY id DESC`,
      [salesMonth]
    ),
  ]);

  // Aggregate current & previous month exact tax-excluded sales + return slips from in-RAM posCache
  const revByMonth = new Map();
  const returnRaw = [];
  for (const r of allReceipts) {
    if (r.sales_month !== salesMonth && r.sales_month !== prevMonth) continue;
    if (r.sales_month === salesMonth && r.div_type === 'Return') returnRaw.push(r);
    if (r.div_type !== 'Sales' && r.div_type !== 'Return') continue;
    const agg = revByMonth.get(r.sales_month) || {
      net_incl_total: 0, net_excl_total: 0, gross_sales_incl: 0, return_abs_incl: 0, sales_slips: 0, return_slips: 0,
    };
    const incl = Number(r.net_sales_incl) || 0;
    const excl = calcNetSalesExcl(r.slip_no, incl, slipExclMap);
    agg.net_incl_total += incl;
    agg.net_excl_total += excl;
    if (r.div_type === 'Sales') {
      agg.gross_sales_incl += incl;
      agg.sales_slips += 1;
    } else {
      agg.return_abs_incl += Math.abs(incl);
      agg.return_slips += 1;
    }
    revByMonth.set(r.sales_month, agg);
  }
  const l1ByMonth = new Map(l1RevRows.map(r => [r.sales_month, r]));

  const curPos = revByMonth.get(salesMonth) || {};
  const prevPos = revByMonth.get(prevMonth) || {};
  const autoBenomRevThisExcl = Math.round(Number(curPos.net_excl_total) || 0);
  const autoBenomRevLastExcl = Math.round(Number(prevPos.net_excl_total) || 0);
  const layer1ThisExcl = Math.round(Number(l1ByMonth.get(salesMonth)?.net_excl_total) || 0);
  const layer1LastExcl = Math.round(Number(l1ByMonth.get(prevMonth)?.net_excl_total) || 0);

  const revenueCapExcl = Number(period?.revenue_cap_excl) || DEFAULT_REVENUE_CAP_EXCL;
  const storeGrowthMinPct = Number(period?.store_growth_min_pct) || DEFAULT_STORE_GROWTH_MIN_PCT;
  const benomTargetExcl = Number(period?.benom_target_excl) || DEFAULT_BENOM_TARGET_EXCL;
  const tier35mReward = DEFAULT_TIER_35M_REWARD;

  const hasBenomOverride =
    period?.benom_rev_override_excl !== null &&
    period?.benom_rev_override_excl !== undefined &&
    period?.benom_rev_override_excl !== '';
  const benomRevThisExcl = hasBenomOverride
    ? Math.round(Number(period.benom_rev_override_excl) || 0)
    : autoBenomRevThisExcl;

  const storeRevMode = period?.store_rev_mode === 'manual' ? 'manual' : 'benom';
  const storeRevThisExcl = storeRevMode === 'manual'
    ? Math.round(Number(period?.store_rev_this_excl) || 0)
    : benomRevThisExcl;
  const storeRevLastExcl = storeRevMode === 'manual'
    ? Math.round(Number(period?.store_rev_last_excl) || 0)
    : autoBenomRevLastExcl;

  const storeGrowthPct = storeRevLastExcl > 0
    ? Number(((storeRevThisExcl / storeRevLastExcl) * 100).toFixed(1))
    : null;
  const benomGrowthPct = autoBenomRevLastExcl > 0
    ? Number(((benomRevThisExcl / autoBenomRevLastExcl) * 100).toFixed(1))
    : null;

  const revenueCapPassed = benomRevThisExcl < revenueCapExcl;
  const storeGrowthPassed = storeGrowthPct !== null && storeGrowthPct >= storeGrowthMinPct;
  const targetAchievementPct = benomTargetExcl > 0
    ? Number(((benomRevThisExcl / benomTargetExcl) * 100).toFixed(1))
    : 0;
  const teamPoolTier = evalTeamPoolTier(targetAchievementPct);
  const teamPoolVnd = revenueCapPassed ? teamPoolTier.pool_vnd : 0;

  // Build return warning lookup by date
  const returnsByDate = new Map();
  for (const ret of returnRaw) {
    const dt = String(ret.sales_date || '').slice(0, 10);
    if (!returnsByDate.has(dt)) returnsByDate.set(dt, []);
    returnsByDate.get(dt).push(Math.abs(Number(ret.net_sales_incl) || 0));
  }

  // Build transparency override map by slip_no (latest entry wins)
  const form5OverrideBySlip = new Map();
  const form5AdjByEmp = new Map();
  for (const tr of transparencyRecords) {
    const slip = String(tr.slip_no || '').trim();
    const overrideCode = String(tr.override_earner_code || '').trim();
    if (slip && overrideCode && !form5OverrideBySlip.has(slip)) {
      form5OverrideBySlip.set(slip, { emp_code: overrideCode, record_id: tr.id, issue_type: tr.issue_type });
    }
    const ec = String(tr.emp_code || '').trim();
    const adj = Math.round(Number(tr.adjustment_vnd) || 0);
    if (ec && adj !== 0) {
      form5AdjByEmp.set(ec, (form5AdjByEmp.get(ec) || 0) + adj);
    }
  }

  const byEmpCode = new Map(staffRows.map(s => [s.emp_code, s]));
  const matchStaff = buildStaffMatcher(staffRows);

  const receiptsByEmp = new Map();
  const unmatchedSet = new Set();
  const tierCounts = { T1_5M: 0, T2_15M: 0, T3_25M: 0, T4_35M: 0 };

  const qualifyingReceipts = qualifyingRaw.map(r => {
    const netIncl = Math.round(Number(r.net_sales_incl) || 0);
    const tier = evalReceiptTier(netIncl, tier35mReward);
    if (tier.code in tierCounts) tierCounts[tier.code] += 1;

    const slipNo = String(r.slip_no || '').trim();
    const dt = String(r.sales_date || '').slice(0, 10);
    const returnWarning = (returnsByDate.get(dt) || []).some(absRet => Math.abs(absRet - netIncl) <= 1000);

    let matchedStaff = null;
    let attributionSource = 'unmatched';
    const f5 = form5OverrideBySlip.get(slipNo);
    if (f5 && byEmpCode.has(f5.emp_code)) {
      matchedStaff = byEmpCode.get(f5.emp_code);
      attributionSource = 'form5_override';
    } else if (r.sales_care_staff) {
      const mCare = matchStaff(r.sales_care_staff);
      if (mCare) {
        matchedStaff = mCare;
        attributionSource = 'sales_care';
      }
    }
    if (!matchedStaff) {
      const mPos = matchStaff(r.sales_staff);
      if (mPos) {
        matchedStaff = mPos;
        attributionSource = 'pos_cashier';
      } else if (r.sales_staff) {
        unmatchedSet.add(String(r.sales_staff).trim());
      }
    }

    const isStoreTeam = matchedStaff?.team_group === 'STORE';
    const item = {
      slip_no: slipNo,
      store_code: r.store_code,
      pos_terminal: r.pos_terminal,
      sales_date: r.sales_date,
      sales_hour: r.sales_hour,
      items: Number(r.items) || 0,
      net_sales_incl: netIncl,
      net_sales_excl: calcNetSalesExcl(slipNo, netIncl, slipExclMap),
      disc_on_total: Math.round(Math.abs(Number(r.disc_on_total) || 0)),
      disc_pct: Number(r.disc_pct) || 0,
      sales_staff_raw: r.sales_staff || '',
      sales_care_staff: r.sales_care_staff || '',
      channel: r.channel || 'Offline',
      online_platform: r.online_platform || '',
      matched_emp_code: matchedStaff?.emp_code || '',
      matched_full_name: matchedStaff?.full_name || '',
      matched_team_group: matchedStaff?.team_group || '',
      attribution_source: attributionSource,
      form5_record_id: f5?.record_id || null,
      tier_code: tier.code,
      tier_label: tier.label,
      reward_vnd: tier.reward_vnd,
      is_store_team: isStoreTeam,
      non_store_warning: Boolean(matchedStaff && !isStoreTeam),
      return_warning: returnWarning,
    };

    if (matchedStaff) {
      if (!receiptsByEmp.has(matchedStaff.emp_code)) receiptsByEmp.set(matchedStaff.emp_code, []);
      receiptsByEmp.get(matchedStaff.emp_code).push(item);
    }
    return item;
  });

  // Step 5: HR eligibility counts for equal team share
  const eligibleBenomStaff = staffRows.filter(
    s =>
      s.team_group !== 'EXCLUDED' &&
      Number(s.is_official) === 1 &&
      Number(s.no_discipline) === 1 &&
      Number(s.still_working) === 1
  );
  const eligibleBenomCount = eligibleBenomStaff.length;
  const equalTeamShareVnd = eligibleBenomCount > 0 ? Math.round(teamPoolVnd / eligibleBenomCount) : 0;

  let provisionalReceiptTotal = 0;
  let qualifiedReceiptTotal = 0;
  let teamDistributedTotal = 0;
  let adjustmentsTotal = 0;
  let finalPayoutTotal = 0;
  let signedCount = 0;
  let storeTeamCount = 0;
  let eligibleStoreCount = 0;
  let ineligibleCount = 0;

  const computedStaffRows = staffRows.map(s => {
    const isOfficial = Number(s.is_official) === 1;
    const noDiscipline = Number(s.no_discipline) === 1;
    const stillWorking = Number(s.still_working) === 1;
    const isExcluded = s.team_group === 'EXCLUDED';
    const hrEligible = !isExcluded && isOfficial && noDiscipline && stillWorking;
    const isStore = s.team_group === 'STORE';

    if (isStore) storeTeamCount += 1;
    if (isStore && hrEligible) eligibleStoreCount += 1;
    if (!hrEligible) ineligibleCount += 1;

    const myReceipts = receiptsByEmp.get(s.emp_code) || [];
    const receiptSalesIncl = myReceipts.reduce((sum, x) => sum + x.net_sales_incl, 0);
    const provisionalReceiptBonus = isStore
      ? myReceipts.reduce((sum, x) => sum + x.reward_vnd, 0)
      : 0;
    const rawNonStoreReceiptBonus = !isStore
      ? myReceipts.reduce((sum, x) => sum + x.reward_vnd, 0)
      : 0;

    const qualifiedReceiptBonus =
      revenueCapPassed && storeGrowthPassed && hrEligible && isStore
        ? provisionalReceiptBonus
        : 0;
    const teamShareVnd = hrEligible && revenueCapPassed ? equalTeamShareVnd : 0;
    const form5AdjVnd = form5AdjByEmp.get(s.emp_code) || 0;
    const manualAdjVnd = Math.round(Number(s.manual_adj_vnd) || 0);
    const totalAdjVnd = form5AdjVnd + manualAdjVnd;
    const totalBonusVnd = hrEligible
      ? Math.max(0, qualifiedReceiptBonus + teamShareVnd + totalAdjVnd)
      : 0;

    provisionalReceiptTotal += provisionalReceiptBonus;
    qualifiedReceiptTotal += qualifiedReceiptBonus;
    teamDistributedTotal += teamShareVnd;
    if (hrEligible) adjustmentsTotal += totalAdjVnd;
    finalPayoutTotal += totalBonusVnd;
    if (Number(s.emp_signed) === 1) signedCount += 1;

    const failReasons = [];
    if (isExcluded) failReasons.push('Loại trừ');
    if (!isOfficial) failReasons.push('Thử việc');
    if (!noDiscipline) failReasons.push('Bị kỷ luật');
    if (!stillWorking) failReasons.push('Đã nghỉ việc');

    return {
      sales_month: s.sales_month,
      emp_code: s.emp_code,
      full_name: s.full_name,
      role_title: s.role_title || '',
      department: s.department || '',
      team_group: s.team_group || 'STORE',
      pos_alias: s.pos_alias || '',
      is_official: isOfficial ? 1 : 0,
      no_discipline: noDiscipline ? 1 : 0,
      still_working: stillWorking ? 1 : 0,
      hr_eligible: hrEligible,
      fail_reasons: failReasons,
      qualifying_receipt_count: myReceipts.length,
      qualifying_receipt_sales_incl: receiptSalesIncl,
      provisional_receipt_bonus_vnd: provisionalReceiptBonus,
      non_store_receipt_bonus_vnd: rawNonStoreReceiptBonus,
      qualified_receipt_bonus_vnd: qualifiedReceiptBonus,
      team_share_vnd: teamShareVnd,
      form5_adj_vnd: form5AdjVnd,
      manual_adj_vnd: manualAdjVnd,
      adj_reason: s.adj_reason || '',
      total_adj_vnd: totalAdjVnd,
      total_bonus_vnd: totalBonusVnd,
      emp_signed: Number(s.emp_signed) === 1 ? 1 : 0,
      emp_signed_at: s.emp_signed_at || '',
      updated_by: s.updated_by || '',
      updated_at: s.updated_at || '',
    };
  });

  // Sort: Store eligible first, then BENOM eligible, then highest total bonus, then emp_code
  computedStaffRows.sort((a, b) => {
    const groupRank = (g) => (g === 'STORE' ? 0 : g === 'BENOM_ALL' ? 1 : 2);
    if (groupRank(a.team_group) !== groupRank(b.team_group)) {
      return groupRank(a.team_group) - groupRank(b.team_group);
    }
    if (b.total_bonus_vnd !== a.total_bonus_vnd) return b.total_bonus_vnd - a.total_bonus_vnd;
    return a.emp_code.localeCompare(b.emp_code);
  });

  return {
    month: salesMonth,
    prev_month: prevMonth,
    available_months: availableMonths,
    period: {
      ...period,
      revenue_cap_excl: revenueCapExcl,
      store_growth_min_pct: storeGrowthMinPct,
      store_rev_mode: storeRevMode,
      store_rev_this_excl: storeRevThisExcl,
      store_rev_last_excl: storeRevLastExcl,
      benom_target_excl: benomTargetExcl,
      tier_35m_reward: tier35mReward,
      locked: Number(period?.locked) === 1 ? 1 : 0,
    },
    revenue_sources: {
      auto_benom_rev_this_excl: autoBenomRevThisExcl,
      auto_benom_rev_last_excl: autoBenomRevLastExcl,
      auto_benom_rev_this_incl: Math.round(Number(curPos.net_incl_total) || 0),
      auto_benom_rev_last_incl: Math.round(Number(prevPos.net_incl_total) || 0),
      layer1_this_excl: layer1ThisExcl,
      layer1_last_excl: layer1LastExcl,
      sales_slips_this: Number(curPos.sales_slips) || 0,
      return_slips_this: Number(curPos.return_slips) || 0,
      sales_slips_last: Number(prevPos.sales_slips) || 0,
    },
    gates: {
      benom_rev_this_excl: benomRevThisExcl,
      benom_rev_last_excl: autoBenomRevLastExcl,
      benom_growth_pct: benomGrowthPct,
      revenue_cap_excl: revenueCapExcl,
      revenue_cap_passed: revenueCapPassed,
      store_rev_mode: storeRevMode,
      store_rev_this_excl: storeRevThisExcl,
      store_rev_last_excl: storeRevLastExcl,
      store_growth_min_pct: storeGrowthMinPct,
      store_growth_pct: storeGrowthPct,
      store_growth_passed: storeGrowthPassed,
      benom_target_excl: benomTargetExcl,
      target_achievement_pct: targetAchievementPct,
      team_pool_tier: teamPoolTier,
      team_pool_vnd: teamPoolVnd,
    },
    summary: {
      total_staff_count: computedStaffRows.length,
      store_team_count: storeTeamCount,
      eligible_store_count: eligibleStoreCount,
      eligible_benom_count: eligibleBenomCount,
      ineligible_count: ineligibleCount,
      signed_count: signedCount,
      qualifying_receipts_count: qualifyingReceipts.length,
      qualifying_receipts_value_incl: qualifyingReceipts.reduce((s, r) => s + r.net_sales_incl, 0),
      tier_counts: tierCounts,
      provisional_receipt_total_vnd: provisionalReceiptTotal,
      qualified_receipt_total_vnd: qualifiedReceiptTotal,
      equal_team_share_vnd: equalTeamShareVnd,
      team_distributed_total_vnd: teamDistributedTotal,
      adjustments_total_vnd: adjustmentsTotal,
      final_payout_total_vnd: finalPayoutTotal,
      transparency_count: transparencyRecords.length,
      unmatched_pos_count: unmatchedSet.size,
      non_store_receipt_count: qualifyingReceipts.filter(r => r.non_store_warning).length,
      return_warning_count: qualifyingReceipts.filter(r => r.return_warning).length,
    },
    staff_rows: computedStaffRows,
    qualifying_receipts: qualifyingReceipts,
    transparency_records: transparencyRecords,
    unmatched_pos_names: Array.from(unmatchedSet),
  };
}
