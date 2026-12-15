import { POE2Cache, poe2 } from '../poe2_cache.js';
import { isInGameMemorySafe } from '../core/offsets.js';
import { getLockedCellCount } from '../core/inventory_locks.js';
import { isEmbeddedWindowMode, onSessionReset } from '../core/unified_menu_host.js';
import {
  PALETTE,
  colorToU32,
  escImGui,
  rawDrawText,
  getCachedMV,
  getEffectiveAvailWidth,
  installFormatFirewall,
  clampWindowToViewport,
  setStandaloneWindowHints,
  withTheme,
  withWindow,
  withChild,
  withCard,
  withTable,
  gradientHeaderBar,
  gradientDivider,
  sectionHeader,
  statusBadge,
  progressMeter,
  segmentedTabs,
  uiPresetStrip,
  uiKpiStrip,
  uiChipGroup,
  uiToggle,
  uiSliderInt,
  uiButton,
  uiConfirmButton,
  uiEmptyState,
  uiHelpMarker,
  hotkeyPill,
  dockButton,
  pushToast,
} from '../core/imgui_theme.js';
import { CAMPAIGN_STEPS, STEP_KIND, REWARD_KIND } from './catalog.js';
import {
  PLUGIN_NAME,
  Q,
  QUEST_STATE,
  QUEST_PRESETS,
  DEFAULT_SETTINGS,
  loadQuestSettings,
  saveQuestSetting,
  applyQuestPreset,
  markStepCompleted,
  persistQuestProgress,
  resetQuestSession,
  redoQuestStep,
} from './state.js';
import { getCampaignSummary, isStepEnabledBySettings } from './planner.js';
import { onToggleQuestMaster, resumeQuestAutomator } from './engine.js';

const GRID_TO_WORLD = 250.0 / 23.0;

let _firewallInstalled = false;
const _actFilterState = { value: 'all' };
const _hotkeyBindState = { key: 297, ctrl: false, shift: false, alt: false, listening: false };

const UI_TABS = Object.freeze([
  { id: 'cockpit', label: 'Cockpit' },
  { id: 'steps', label: 'Act 1-6 Steps' },
  { id: 'choices', label: 'Rewards & Choices' },
  { id: 'town', label: 'Town Services' },
  { id: 'settings', label: 'Combat & Travel' },
]);

const ACT_FILTER_CHIPS = Object.freeze([
  { id: 'all', label: 'All Acts', tone: 'gold' },
  { id: '1', label: 'Act 1', tone: 'cyan' },
  { id: '2', label: 'Act 2', tone: 'amber' },
  { id: '3', label: 'Act 3', tone: 'emerald' },
  { id: '4', label: 'Act 4', tone: 'violet' },
  { id: '5', label: 'Act 5', tone: 'crimson' },
  { id: '6', label: 'Act 6', tone: 'gold' },
]);

const CHOICE_GROUPS = Object.freeze([
  {
    key: 'act1Charm',
    label: 'Act 1 Finn Charm (Freythorn)',
    chips: [
      { id: 'thawing', label: 'Thawing (Cold)', tone: 'cyan' },
      { id: 'ruby', label: 'Ruby (Fire)', tone: 'crimson' },
      { id: 'topaz', label: 'Topaz (Light)', tone: 'gold' },
    ],
  },
  {
    key: 'act2Relic',
    label: 'Act 2 Medallion Altar (Valley of the Titans)',
    chips: [
      { id: 'charm_charges', label: '+30% Charm Charges', tone: 'gold' },
      { id: 'mana_flask', label: '+15% Mana Flask', tone: 'cyan' },
    ],
  },
  {
    key: 'act3Venom',
    label: 'Act 3 Servi Venom Draught',
    chips: [
      { id: 'stun_threshold', label: '+25% Stun Thresh', tone: 'amber' },
      { id: 'elemental_ailment', label: '+30% Ailment Thresh', tone: 'emerald' },
      { id: 'mana_regen', label: '+25% Mana Regen', tone: 'cyan' },
    ],
  },
  {
    key: 'act4PrisonFlask',
    label: 'Act 4 Abandoned Prison Chapel Shrine',
    chips: [
      { id: 'life_flask', label: '+30% Life Flask', tone: 'crimson' },
      { id: 'mana_flask', label: '+30% Mana Flask', tone: 'cyan' },
    ],
  },
  {
    key: 'act4Tattoos',
    label: 'Act 4 Halls of the Dead Tattoos',
    chips: [
      { id: 'resistances', label: '+5% Resistances', tone: 'emerald' },
      { id: 'attributes', label: '+5 Attributes', tone: 'gold' },
    ],
  },
  {
    key: 'act4SharkFin',
    label: 'Act 4 Kaimana Shark Fin Reward',
    chips: [
      { id: 'skill_gem', label: 'Uncut Skill Gem', tone: 'gold' },
      { id: 'support_gem', label: 'Uncut Support Gem', tone: 'cyan' },
      { id: 'spirit_gem', label: 'Uncut Spirit Gem', tone: 'violet' },
    ],
  },
]);

let _activeTab = 'cockpit';

onSessionReset(() => {
  _activeTab = 'cockpit';
  _actFilterState.value = 'all';
  _hotkeyBindState.listening = false;
});

export function isQuestHotkeyListening() {
  return Boolean(_hotkeyBindState.listening);
}

function stateBadgeTone(st) {
  if (st === QUEST_STATE.COMPLETE) return 'emerald';
  if (st === QUEST_STATE.FIGHTING_BOSS || st === QUEST_STATE.DEATH_RECOVERY) return 'crimson';
  if (st === QUEST_STATE.SUSPENDED) return 'amber';
  if (st === QUEST_STATE.IDLE) return 'muted';
  return 'gold';
}

function syncHotkeyFromSettings() {
  if (_hotkeyBindState.listening) return;
  const keys = typeof ImGui !== 'undefined' && ImGui && ImGui.Key ? ImGui.Key : null;
  const defaultF8 = keys && keys.F8 !== undefined ? Number(keys.F8) : 297;
  const raw = Q.settings.hotkey;
  if (raw === 0 || raw === '' || raw === null || raw === -1) {
    _hotkeyBindState.key = 0;
  } else if (typeof raw === 'string' && keys && keys[raw] !== undefined) {
    _hotkeyBindState.key = Number(keys[raw]);
  } else if (Number.isFinite(Number(raw)) && Number(raw) > 0) {
    _hotkeyBindState.key = Number(raw);
  } else {
    _hotkeyBindState.key = defaultF8;
  }
  _hotkeyBindState.ctrl = Boolean(Q.settings.hotkeyCtrl);
  _hotkeyBindState.shift = Boolean(Q.settings.hotkeyShift);
  _hotkeyBindState.alt = Boolean(Q.settings.hotkeyAlt);
}

function drawCockpitTab(ImGuiObj, summary) {
  const clickedPresetId = uiPresetStrip(
    ImGuiObj,
    'qa_presets',
    QUEST_PRESETS,
    String(Q.settings.mode || 'full_rewards'),
    {
      label: 'Campaign Profile',
    }
  );
  if (clickedPresetId) {
    const presetObj = QUEST_PRESETS.find((p) => p.id === clickedPresetId);
    if (presetObj && presetObj.patch) {
      applyQuestPreset(presetObj.patch);
      pushToast('Quest Automator', `Applied profile: ${presetObj.label}`, 'gold');
    }
  }

  ImGuiObj.spacing();

  const flagTone = summary.flagStatus === 'live' ? 'emerald' : summary.flagStatus === 'drifted' ? 'crimson' : 'muted';
  uiKpiStrip(ImGuiObj, 'qa_kpis', [
    { label: 'STATE', value: String(Q.state || 'IDLE'), tone: stateBadgeTone(Q.state) },
    {
      label: 'CAMPAIGN',
      value: `${summary.enabledDone}/${summary.enabledTotal} (${summary.pct}%)`,
      tone: 'gold',
    },
    {
      label: 'REWARDS',
      value: `${summary.optionalDone}/${summary.optionalTotal}`,
      tone: 'emerald',
    },
    {
      label: 'QUEST FLAGS',
      value: summary.flagStatus === 'live' ? `LIVE (${summary.flagChunks}c)` : summary.flagStatus.toUpperCase(),
      tone: flagTone,
    },
  ]);

  ImGuiObj.spacing();
  progressMeter(
    ImGuiObj,
    summary.enabledTotal > 0 ? summary.enabledDone / summary.enabledTotal : 1,
    `Act ${summary.currentAct === 10 ? 'Endgame' : summary.currentAct} Progress: ${summary.pct}%`,
    'gold'
  );

  ImGuiObj.spacing();
  withCard(ImGuiObj, 'qa_live_objective', { title: 'Active Objective & World Route', tone: 'gold' }, () => {
    ImGuiObj.text(`Step: ${escImGui(Q.activeStepTitle || 'Idle - Enable to begin')}`);
    ImGuiObj.text(`Status: ${escImGui(Q.statusText || 'Idle')}`);
    ImGuiObj.text(`Current Area: ${escImGui(Q.lastAreaName || Q.lastAreaId || 'Unknown')}`);
    if (Q.activeStepAreaId) {
      ImGuiObj.text(`Target Area: ${escImGui(Q.activeStepAreaId)}`);
    }
    if (Q.activeRoute && Array.isArray(Q.activeRoute.hops) && Q.activeRoute.hops.length > 0) {
      const hopsStr = Q.activeRoute.hops
        .slice(0, 5)
        .map((h) => `${h.to}[${h.kind}]`)
        .join(' -> ');
      ImGuiObj.text(`Route (${Q.activeRoute.hops.length} hops): ${escImGui(hopsStr)}`);
    }
    if (Q.heldQuestItems.length > 0) {
      const heldStr = Q.heldQuestItems.map((it) => it.name).join(', ');
      ImGuiObj.text(`Held Quest Items: ${escImGui(heldStr)}`);
    }
    if (Q.bagLowSpaceWarning) {
      ImGuiObj.spacing();
      statusBadge(ImGuiObj, 'BACKPACK FULL - FREE SLOTS FOR QUEST ITEMS', 'crimson');
    }
    if (Q.suspendReason) {
      ImGuiObj.spacing();
      statusBadge(ImGuiObj, `PAUSED: ${escImGui(Q.suspendReason)}`, 'amber');
      ImGuiObj.sameLine(0, 8);
      if (uiButton(ImGuiObj, 'Resume##qa_resume', { tone: 'emerald', compact: true })) {
        resumeQuestAutomator();
      }
    }
  });

  ImGuiObj.spacing();
  withCard(ImGuiObj, 'qa_recent_log', { title: 'Live Activity Log', tone: 'cyan' }, () => {
    if (Q.logs.length === 0) {
      uiEmptyState(ImGuiObj, 'No quest activity yet', 'Enable Quest Automator or press F8 to start.');
    } else {
      const start = Math.max(0, Q.logs.length - 8);
      for (let i = Q.logs.length - 1; i >= start; i--) {
        ImGuiObj.textDisabled(escImGui(Q.logs[i].msg));
      }
    }
  });
}

function drawStepsTab(ImGuiObj) {
  const pickedAct = uiChipGroup(ImGuiObj, 'qa_act_chips', ACT_FILTER_CHIPS, _actFilterState.value, {
    maxPerRow: 7,
  });
  if (pickedAct && pickedAct.changed && typeof pickedAct.selected === 'string') {
    _actFilterState.value = pickedAct.selected;
  }

  ImGuiObj.spacing();
  const availW = getEffectiveAvailWidth(ImGuiObj, 360);
  const tblFlags = (ImGuiObj.TableFlags?.BordersInnerH || 0) | (ImGuiObj.TableFlags?.RowBg || 0);
  withChild(ImGuiObj, 'qa_steps_scroll', 0, 280, 0, 0, () => {
    withTable(ImGuiObj, 'qa_steps_tbl', 4, tblFlags, Math.max(220, availW - 8), 0, () => {
      ImGuiObj.tableSetupColumn('Act', ImGuiObj.TableColumnFlags?.WidthFixed || 16, 42);
      ImGuiObj.tableSetupColumn('Objective', ImGuiObj.TableColumnFlags?.WidthStretch || 8, 1);
      ImGuiObj.tableSetupColumn('Tag', ImGuiObj.TableColumnFlags?.WidthFixed || 16, 68);
      ImGuiObj.tableSetupColumn('Action', ImGuiObj.TableColumnFlags?.WidthFixed || 16, 96);
      ImGuiObj.tableHeadersRow();

      for (let i = 0; i < CAMPAIGN_STEPS.length; i++) {
        const step = CAMPAIGN_STEPS[i];
        if (_actFilterState.value !== 'all' && String(step.act) !== _actFilterState.value) continue;

        const done = Q.completedStepIds.has(step.id);
        const skipped = Q.skippedStepIds.has(step.id);
        const active = Q.activeStepId === step.id;
        const enabled = isStepEnabledBySettings(step);

        ImGuiObj.tableNextRow();
        ImGuiObj.tableSetColumnIndex(0);
        ImGuiObj.text(step.act === 10 ? 'END' : `A${step.act}`);

        ImGuiObj.tableSetColumnIndex(1);
        const prefix = active ? '> ' : done ? '[OK] ' : skipped ? '[SKIP] ' : '';
        if (done || !enabled) {
          ImGuiObj.textDisabled(escImGui(`${prefix}${step.title}`));
        } else {
          ImGuiObj.text(escImGui(`${prefix}${step.title}`));
        }

        ImGuiObj.tableSetColumnIndex(2);
        const tone = done ? 'emerald' : active ? 'gold' : step.rewardKind === REWARD_KIND.MAIN ? 'cyan' : 'violet';
        statusBadge(ImGuiObj, step.rewardKind, tone, { compact: true });

        ImGuiObj.tableSetColumnIndex(3);
        if (!done && step.stepKind !== STEP_KIND.COMPLETE) {
          if (uiButton(ImGuiObj, `Go##qa_go_${i}`, { tone: 'gold', compact: true })) {
            Q.manualStepOverrideId = step.id;
            Q.skippedStepIds.delete(step.id);
            persistQuestProgress();
          }
          ImGuiObj.sameLine(0, 4);
          if (uiButton(ImGuiObj, `Done##qa_dn_${i}`, { tone: 'emerald', compact: true })) {
            markStepCompleted(step.id, 'manual-ui');
          }
        } else if (done) {
          if (uiButton(ImGuiObj, `Redo##qa_rd_${i}`, { tone: 'muted', compact: true })) {
            redoQuestStep(step.id);
          }
        }
      }
    });
  });
}

function drawChoicesTab(ImGuiObj) {
  withCard(ImGuiObj, 'qa_opt_cats', { title: 'Optional Campaign Rewards & Trials', tone: 'emerald' }, () => {
    const toggles = [
      ['includePassives', 'Weapon Set Passives (+2)', 'gold'],
      ['includeSpirit', 'Permanent Spirit (+30)', 'cyan'],
      ['includeResistances', 'Permanent Elemental Res (+10%)', 'emerald'],
      ['includeLife', 'Permanent Max Life (+20)', 'crimson'],
      ['includePermanentBuffs', 'Permanent Buff Altars & Vials', 'violet'],
      ['includeTrials', 'Ascendancy Trials (Sekhema / Chaos)', 'amber'],
      ['includeBenches', 'Town Benches (Salvage / Reforge)', 'info'],
      ['autoConsumeQuestBooks', 'Auto-Use Quest Books, Skulls & Essences (0x007B)', 'gold'],
    ];
    for (let i = 0; i < toggles.length; i++) {
      const [key, label, tone] = toggles[i];
      const mv = getCachedMV(null, `qa_tog_${key}`, Boolean(Q.settings[key]));
      mv.value = Boolean(Q.settings[key]);
      uiToggle(ImGuiObj, `${label}##qa_${key}`, mv, {
        tone,
        onChange: (v) => saveQuestSetting(key, v),
      });
    }
  });

  ImGuiObj.spacing();
  withCard(ImGuiObj, 'qa_perm_choices', { title: 'Permanent Reward Choice Preferences', tone: 'gold' }, () => {
    for (let i = 0; i < CHOICE_GROUPS.length; i++) {
      const g = CHOICE_GROUPS[i];
      sectionHeader(ImGuiObj, g.label);
      const cur = String((Q.settings.choices && Q.settings.choices[g.key]) || g.chips[0].id);
      const picked = uiChipGroup(ImGuiObj, `qa_ch_${g.key}`, g.chips, cur, { maxPerRow: 3 });
      if (picked && picked.changed && typeof picked.selected === 'string' && picked.selected !== cur) {
        const nextChoices = { ...(Q.settings.choices || {}), [g.key]: picked.selected };
        saveQuestSetting('choices', nextChoices);
      }
    }
  });
}

function drawTownServicesTab(ImGuiObj) {
  const sliderW = Math.max(120, getEffectiveAvailWidth(ImGuiObj, 260) - 24);
  const lockedCount = typeof getLockedCellCount === 'function' ? getLockedCellCount() : 0;

  uiKpiStrip(ImGuiObj, 'qa_town_kpi', [
    { label: 'Identified', value: String(Q.itemsIdentifiedSession || 0), tone: 'violet' },
    { label: 'Salvaged', value: String(Q.itemsSalvagedSession || 0), tone: 'cyan' },
    {
      label: 'Disenchant / Sold',
      value: `${Q.itemsDisenchantedSession || 0} / ${Q.itemsVendoredSession || 0}`,
      tone: 'amber',
    },
    { label: 'Stashed', value: String(Q.itemsStashedSession || 0), tone: 'emerald' },
    { label: 'Town Trips', value: String(Q.townTripsSession || 0), tone: 'gold' },
  ]);

  ImGuiObj.spacing();
  withCard(ImGuiObj, 'qa_town_pipeline', { title: 'Autonomous Town Maintenance Pipeline', tone: 'gold' }, () => {
    const phaseLabel = Q.townMaintPhase ? `Active Stage: ${Q.townMaintPhase.toUpperCase()}` : 'Pipeline Standby';
    statusBadge(ImGuiObj, phaseLabel, Q.townMaintPhase ? 'emerald' : 'muted');
    ImGuiObj.sameLine(0, 8);
    statusBadge(ImGuiObj, `Locked Bag Cells: ${lockedCount}`, lockedCount > 0 ? 'gold' : 'info');
    if (Q.townReturnAreaId) {
      ImGuiObj.sameLine(0, 8);
      statusBadge(ImGuiObj, `Return -> ${Q.townReturnAreaId}`, 'cyan');
    }

    ImGuiObj.spacing();
    const svcToggles = [
      ['autoTownMaintenance', 'Enable Full Town Maintenance Pipeline', 'emerald'],
      ['autoTownTripOnFullBag', 'Auto Town-Trip (0x00DD Portal) When Backpack Fills', 'gold'],
      ['autoUseHealingWell', 'Stage 1: Healing Well Refill (HP / Mana / Flasks)', 'emerald'],
      ['autoIdentifyWithWisdomScroll', 'Identify Unidentified Items with Scrolls of Wisdom in Town', 'violet'],
      ['autoIdentifyAtHoodedOne', 'Stage 2: Mass-Identify at Hooded One / Doryani', 'violet'],
      ['autoSalvageBench', 'Stage 3: Salvage Bench (Quality & Sockets -> 0x0085)', 'cyan'],
      ['autoDisenchant', 'Stage 4: Disenchant Magic/Rare Gear (Una/Zarka/Servi/Rog)', 'amber'],
      ['autoVendorSell', 'Stage 5: Vendor Sell Junk Gear for Gold (0x00E0 / 0x00E4)', 'amber'],
      ['autoStashItems', 'Stage 6: Auto-Stash Currency, Gems, Runes & Valuables', 'gold'],
      ['autoSpendPassives', 'Auto-Spend Planned Passives in Town (0x0041, Opt-In)', 'violet'],
      ['escalatingGoalBans', 'Escalating Bans for Unreachable Quest Goals (Opt-In)', 'cyan'],
      ['useExtractedQuestStates', 'Use Extracted Quest State Table (Experimental, Opt-In)', 'cyan'],
      ['autoGrind', 'Grind Detour When Under-Levelled or Dying to a Boss', 'amber'],
    ];
    for (let i = 0; i < svcToggles.length; i++) {
      const [key, label, tone] = svcToggles[i];
      const mv = getCachedMV(null, `qa_twn_${key}`, Boolean(Q.settings[key]));
      mv.value = Boolean(Q.settings[key]);
      uiToggle(ImGuiObj, `${label}##qa_t_${key}`, mv, {
        tone,
        onChange: (v) => saveQuestSetting(key, v),
      });
    }

    ImGuiObj.spacing();
    const mvFree = getCachedMV(
      null,
      'qa_twn_free',
      Number(Q.settings.townTripFreeSlots) || DEFAULT_SETTINGS.townTripFreeSlots
    );
    mvFree.value = Number(Q.settings.townTripFreeSlots) || DEFAULT_SETTINGS.townTripFreeSlots;
    uiSliderInt(ImGuiObj, 'Auto Town-Trip Below Free Cells##qa_tf', mvFree, 4, 24, {
      suffix: ' cells',
      defaultVal: DEFAULT_SETTINGS.townTripFreeSlots,
      width: sliderW,
      tone: 'gold',
      onChange: (v) => saveQuestSetting('townTripFreeSlots', v),
    });
  });

  ImGuiObj.spacing();
  withCard(ImGuiObj, 'qa_town_protect', { title: 'Item Protection & Safety Guards', tone: 'emerald' }, () => {
    const protToggles = [
      ['protectUniques', 'Protect Uniques (Always Stash, Never Salvage/Sell)', 'gold'],
      ['protectRares', 'Protect Identified Rares (Stash Instead of Disenchant/Sell)', 'cyan'],
      ['keepWisdomScrolls', 'Keep 1 Stack of Scrolls of Wisdom in Backpack', 'info'],
    ];
    for (let i = 0; i < protToggles.length; i++) {
      const [key, label, tone] = protToggles[i];
      const mv = getCachedMV(null, `qa_prt_${key}`, Boolean(Q.settings[key]));
      mv.value = Boolean(Q.settings[key]);
      uiToggle(ImGuiObj, `${label}##qa_p_${key}`, mv, {
        tone,
        onChange: (v) => saveQuestSetting(key, v),
      });
    }

    const mvEv = getCachedMV(
      null,
      'qa_prt_ev',
      Number(Q.settings.protectValuableChaosThreshold ?? DEFAULT_SETTINGS.protectValuableChaosThreshold)
    );
    mvEv.value = Number(Q.settings.protectValuableChaosThreshold ?? DEFAULT_SETTINGS.protectValuableChaosThreshold);
    uiSliderInt(ImGuiObj, 'Protect Items Priced Above##qa_ev', mvEv, 0, 50, {
      suffix: 'c',
      defaultVal: DEFAULT_SETTINGS.protectValuableChaosThreshold,
      width: sliderW,
      tone: 'emerald',
      onChange: (v) => saveQuestSetting('protectValuableChaosThreshold', v),
    });
    ImGuiObj.textColored(
      PALETTE.textMuted,
      escImGui('Locked backpack cells, quest items, currency, gems & runes are NEVER salvaged, disenchanted, or sold.')
    );
  });
}

function drawSettingsTab(ImGuiObj) {
  const sliderW = Math.max(120, getEffectiveAvailWidth(ImGuiObj, 260) - 24);

  withCard(ImGuiObj, 'qa_travel_cfg', { title: 'Navigation, Combat & Survival', tone: 'cyan' }, () => {
    const cfgToggles = [
      ['autoPickupQuestItems', 'Priority Pickup Ground Quest Items', 'gold'],
      ['autoActivateWaypoints', 'Auto-Activate Encountered Waypoints', 'cyan'],
      ['autoActivateCheckpoints', 'Auto-Activate Encountered Checkpoints', 'cyan'],
      ['useCheckpointQuickTravel', 'Allow Checkpoint Quick Travel (0x0382)', 'info'],
      ['autoTownPortalReturn', 'Use Town Portal (0x00DD) From Dead-End Zones', 'cyan'],
      ['autoFallbackAttack', 'Auto-Cast Ready Active Skill If No Rotation Configured', 'gold'],
      ['useDialoguePacketFallback', 'NPC Dialogue Packet Fallback (0x00AD / 0x00B1)', 'amber'],
      ['autoReviveOnDeath', 'Auto-Revive at Checkpoint on Death', 'crimson'],
      ['autoDodgeEnabled', 'Band-1 Auto-Dodge During Bosses & Clearing', 'crimson'],
      ['clearBlockingMonsters', 'Clear Close Hostiles Blocking Quest Path', 'amber'],
      ['kiteBoss', 'Kite Campaign Bosses at Range', 'gold'],
      ['driveNativeRadarGps', 'Drive Native Minimap GPS (setRadarPaths)', 'emerald'],
      ['drawWorldOverlay', 'Draw 2D World Quest Objective Overlay', 'cyan'],
      ['handoffToMapperAtEndgame', 'Auto-Handoff to Endgame Mapper at Ziggurat', 'gold'],
    ];

    for (let i = 0; i < cfgToggles.length; i++) {
      const [key, label, tone] = cfgToggles[i];
      const mv = getCachedMV(null, `qa_set_${key}`, Boolean(Q.settings[key]));
      mv.value = Boolean(Q.settings[key]);
      uiToggle(ImGuiObj, `${label}##qa_s_${key}`, mv, {
        tone,
        onChange: (v) => saveQuestSetting(key, v),
      });
    }

    ImGuiObj.spacing();
    const mvBossR = getCachedMV(
      null,
      'qa_boss_r',
      Number(Q.settings.bossEngageRange) || DEFAULT_SETTINGS.bossEngageRange
    );
    mvBossR.value = Number(Q.settings.bossEngageRange) || DEFAULT_SETTINGS.bossEngageRange;
    uiSliderInt(ImGuiObj, 'Boss Engage Range##qa_br', mvBossR, 18, 70, {
      suffix: 'u',
      defaultVal: DEFAULT_SETTINGS.bossEngageRange,
      width: sliderW,
      tone: 'crimson',
      onChange: (v) => saveQuestSetting('bossEngageRange', v),
    });

    const mvCombatR = getCachedMV(
      null,
      'qa_comb_r',
      Number(Q.settings.combatEngageRadius) || DEFAULT_SETTINGS.combatEngageRadius
    );
    mvCombatR.value = Number(Q.settings.combatEngageRadius) || DEFAULT_SETTINGS.combatEngageRadius;
    uiSliderInt(ImGuiObj, 'Combat Scan Radius##qa_cr', mvCombatR, 24, 120, {
      suffix: 'u',
      defaultVal: DEFAULT_SETTINGS.combatEngageRadius,
      width: sliderW,
      tone: 'amber',
      onChange: (v) => saveQuestSetting('combatEngageRadius', v),
    });
  });

  ImGuiObj.spacing();
  if (
    uiConfirmButton(ImGuiObj, 'Reset All Saved Quest Progress##qa_reset_all', {
      tone: 'crimson',
      confirmLabel: 'Confirm Clear Progress?##qa_reset_all_c',
    })
  ) {
    resetQuestSession('ui-clear', true);
    pushToast('Quest Automator', 'Cleared saved campaign progress for this character.', 'amber');
  }
}

function drawInnerUI(ImGuiObj) {
  loadQuestSettings();
  syncHotkeyFromSettings();
  const summary = getCampaignSummary();

  gradientHeaderBar(ImGuiObj, 'END-TO-END QUEST AUTOMATOR', {
    subtitle: 'PoE2 1.0 Acts 1-6 + Permanent Rewards',
    tone: 'gold',
  });

  const mvEn = getCachedMV(null, 'qa_master_en', Boolean(Q.settings.enabled));
  mvEn.value = Boolean(Q.settings.enabled);
  uiToggle(ImGuiObj, 'Enable Quest Automator##qa_master', mvEn, {
    tone: 'emerald',
    onChange: (v) => onToggleQuestMaster(v),
  });
  ImGuiObj.sameLine(0, 10);
  if (hotkeyPill(ImGuiObj, 'qa_hotkey', _hotkeyBindState, { label: 'Toggle' })) {
    saveQuestSetting('hotkey', _hotkeyBindState.key);
    saveQuestSetting('hotkeyCtrl', Boolean(_hotkeyBindState.ctrl));
    saveQuestSetting('hotkeyShift', Boolean(_hotkeyBindState.shift));
    saveQuestSetting('hotkeyAlt', Boolean(_hotkeyBindState.alt));
  }
  ImGuiObj.sameLine(0, 8);
  uiHelpMarker(
    ImGuiObj,
    'Autonomous PoE2 1.0 campaign runner (Acts 1-6 -> Ziggurat Refuge). Automatically coordinates with QuestFlags bitset, HUD quests, NPC dialogue/rewards, Summon Allies, Quest Objects, Bosses, Caravan/Waypoint travel, and permanent reward books.'
  );

  gradientDivider(ImGuiObj, { tone: 'gold' });

  const nextTab = segmentedTabs(ImGuiObj, 'qa_tabs', UI_TABS, _activeTab);
  if (nextTab) _activeTab = String(nextTab);

  ImGuiObj.spacing();
  if (_activeTab === 'cockpit') {
    drawCockpitTab(ImGuiObj, summary);
  } else if (_activeTab === 'steps') {
    drawStepsTab(ImGuiObj);
  } else if (_activeTab === 'choices') {
    drawChoicesTab(ImGuiObj);
  } else if (_activeTab === 'town') {
    drawTownServicesTab(ImGuiObj);
  } else {
    drawSettingsTab(ImGuiObj);
  }
}

export function drawQuestAutomatorUI() {
  if (typeof ImGui === 'undefined' || !ImGui) return;
  if (!_firewallInstalled) {
    installFormatFirewall(ImGui);
    _firewallInstalled = true;
  }

  if (isEmbeddedWindowMode()) {
    withTheme(ImGui, () => {
      drawInnerUI(ImGui);
    });
    return;
  }

  const mvOpen = getCachedMV(null, 'qa_win_open', true);
  if (!mvOpen.value) return;

  withTheme(ImGui, () => {
    setStandaloneWindowHints(ImGui, { size: { x: 640, y: 560 } });
    withWindow(ImGui, 'Quest Automator##qa_main_win', mvOpen, 0, () => {
      clampWindowToViewport(ImGui);
      dockButton(ImGui, PLUGIN_NAME);
      drawInnerUI(ImGui);
    });
  });
}

const OV_GOLD_FALLBACK = Object.freeze([0.95, 0.78, 0.3, 1.0]);
const OV_BG = Object.freeze([0.06, 0.07, 0.1, 0.82]);
let _ovGoldSrc = null;
let _ovColGold = 0;
let _ovColBg = 0;
let _ovLabelSrc = '';
let _ovLabel = '';
const _ovA = { x: 0, y: 0 };
const _ovB = { x: 0, y: 0 };
const _ovC = { x: 0, y: 0 };
const _ovD = { x: 0, y: 0 };
const _ovE = { x: 0, y: 0 };
const _ovF = { x: 0, y: 0 };

export function drawQuestWorldOverlay() {
  if (!Q.settings.enabled || Q.settings.drawWorldOverlay === false) return;
  if (typeof ImGui === 'undefined' || !ImGui || typeof ImGui.getBackgroundDrawList !== 'function') return;
  const api = POE2Cache.getRawPOE2() || poe2 || null;
  if (!api || !isInGameMemorySafe(api) || typeof api.worldToScreen !== 'function') return;
  if (
    !Number.isFinite(Q.targetGridX) ||
    !Number.isFinite(Q.targetGridY) ||
    (Q.targetGridX === 0 && Q.targetGridY === 0)
  ) {
    return;
  }

  const player = typeof POE2Cache.getLocalPlayer === 'function' ? POE2Cache.getLocalPlayer() : null;
  if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) return;

  const pScr = api.worldToScreen(player.gridX * GRID_TO_WORLD, player.gridY * GRID_TO_WORLD, 0);
  const tScr = api.worldToScreen(Q.targetGridX * GRID_TO_WORLD, Q.targetGridY * GRID_TO_WORLD, 0);
  if (!pScr || !tScr || !tScr.visible) return;

  const dl = ImGui.getBackgroundDrawList();
  if (!dl) return;

  if (_ovGoldSrc !== PALETTE.gold) {
    _ovGoldSrc = PALETTE.gold;
    _ovColGold = colorToU32(PALETTE.gold || OV_GOLD_FALLBACK);
    _ovColBg = colorToU32(OV_BG);
  }
  const label = Q.targetLabel || Q.activeStepTitle || 'Quest';
  if (label !== _ovLabelSrc) {
    _ovLabelSrc = label;
    _ovLabel = rawDrawText(label);
  }
  if (pScr.visible && typeof dl.addLine === 'function') {
    _ovA.x = pScr.x;
    _ovA.y = pScr.y;
    _ovB.x = tScr.x;
    _ovB.y = tScr.y;
    dl.addLine(_ovA, _ovB, _ovColGold, 2.0);
  }
  if (typeof dl.addCircleFilled === 'function') {
    _ovC.x = tScr.x;
    _ovC.y = tScr.y;
    dl.addCircleFilled(_ovC, 6, _ovColGold);
  }
  if (typeof dl.addRectFilled === 'function') {
    _ovD.x = tScr.x + 10;
    _ovD.y = tScr.y - 12;
    _ovE.x = tScr.x + 190;
    _ovE.y = tScr.y + 10;
    dl.addRectFilled(_ovD, _ovE, _ovColBg, 4);
  }
  if (typeof dl.addText === 'function') {
    _ovF.x = tScr.x + 14;
    _ovF.y = tScr.y - 9;
    dl.addText(_ovLabel, _ovF, _ovColGold);
  }
}
