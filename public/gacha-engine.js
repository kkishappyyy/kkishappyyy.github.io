(function (global) {
  'use strict';

  const STORAGE_KEY = 'cc98_pure_sim_v2';
  const POOL_STORAGE_KEY = 'cc98_pure_pool_v3';
  const CC98_CARD_ORIGIN = 'https://card.cc98.org';

  const RARITY_GLYPH = {
    Mystery: '🌌',
    Activity: '🎉',
    SSR: '👑',
    SR: '💠',
    R: '✨',
    N: '🎴',
  };

  function pick(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
  }

  function xpForLevel(level) {
    return 100 + (level - 1) * 75;
  }

  function toCC98Card(raw) {
    const code = raw.code || `C${String(raw.detailId || 0).padStart(4, '0')}`;
    const imageUrl = raw.image
      ? (raw.image.startsWith('http') ? raw.image : CC98_CARD_ORIGIN + raw.image)
      : '';
    return {
      id: 'cc98-' + code,
      code,
      detailId: Number(raw.detailId || 0),
      name: String(raw.name || code),
      rarity: String(raw.rarity || 'N'),
      image: raw.image ? String(raw.image) : '',
      imageUrl,
      glyph: RARITY_GLYPH[raw.rarity] || '🎴',
      source: 'cc98',
    };
  }

  function rollExactRarity(rates, poolByRarity) {
    // 严格按 CC98 公示百分比抽取；若抽中池内暂无卡牌的档位（如 Activity=0），回退到 N（绝不抬高 SSR/Mystery 爆率）
    const roll = Math.random() * 100;
    let acc = 0;
    let chosen = 'N';
    for (const r of global.GameData.RARITY_ORDER) {
      acc += rates[r] || 0;
      if (roll < acc) {
        chosen = r;
        break;
      }
    }

    if (poolByRarity[chosen] && poolByRarity[chosen].length > 0) {
      return chosen;
    }
    // 回退顺序：优先 N -> R -> SR -> 任意有卡的档位
    for (const fb of ['N', 'R', 'SR', 'SSR', 'Mystery', 'Activity']) {
      if (poolByRarity[fb] && poolByRarity[fb].length > 0) return fb;
    }
    return null;
  }

  class GameEngine {
    constructor() {
      this.cc98Pool = this._loadCC98Pool();
      this.cc98ByRarity = this._indexPool(this.cc98Pool.cards);
      this.state = this._loadState();
      this._purgeNonCC98Cards();
    }

    _indexPool(cards) {
      const grouped = { Mystery: [], Activity: [], SSR: [], SR: [], R: [], N: [] };
      (cards || []).forEach((c) => {
        if (grouped[c.rarity]) grouped[c.rarity].push(c);
      });
      return grouped;
    }

    _normalizePoolPayload(payload) {
      if (!payload || !Array.isArray(payload.cards) || payload.cards.length === 0) {
        return null;
      }
      const seen = new Set();
      const validCards = [];
      for (const c of payload.cards) {
        if (!c || !c.name || !c.rarity) continue;
        const code = c.code ? String(c.code).trim() : `C${String(c.detailId || 0).padStart(4, '0')}`;
        if (seen.has(code)) continue;
        seen.add(code);
        validCards.push({
          code,
          detailId: Number(c.detailId || 0),
          name: String(c.name).trim(),
          rarity: String(c.rarity).trim(),
          image: c.image ? String(c.image).trim() : '',
        });
      }
      if (validCards.length === 0) return null;
      const counts = {};
      validCards.forEach((c) => {
        counts[c.rarity] = (counts[c.rarity] || 0) + 1;
      });
      return {
        exportedAt: payload.exportedAt || new Date().toISOString(),
        totalUnique: validCards.length,
        counts,
        cards: validCards,
      };
    }

    _loadCC98Pool() {
      try {
        const raw = localStorage.getItem(POOL_STORAGE_KEY);
        if (raw) {
          const parsed = this._normalizePoolPayload(JSON.parse(raw));
          if (parsed) return parsed;
        }
      } catch {
        // 回退到内置卡池
      }
      return this._normalizePoolPayload(global.CC98DefaultPool) || {
        exportedAt: '',
        totalUnique: 0,
        counts: {},
        cards: [],
      };
    }

    importCC98Pool(payload) {
      const normalized = this._normalizePoolPayload(payload);
      if (!normalized) {
        return { ok: false, error: 'JSON 格式无效或未找到有效卡牌数组（cards）' };
      }
      this.cc98Pool = normalized;
      this.cc98ByRarity = this._indexPool(normalized.cards);
      this._purgeNonCC98Cards();

      let persisted = true;
      try {
        localStorage.setItem(POOL_STORAGE_KEY, JSON.stringify(normalized));
      } catch {
        persisted = false;
      }
      return {
        ok: true,
        totalUnique: normalized.totalUnique,
        counts: normalized.counts,
        persisted,
      };
    }

    resetCC98Pool() {
      try {
        localStorage.removeItem(POOL_STORAGE_KEY);
      } catch {
        // ignore
      }
      this.cc98Pool = this._normalizePoolPayload(global.CC98DefaultPool) || {
        exportedAt: '',
        totalUnique: 0,
        counts: {},
        cards: [],
      };
      this.cc98ByRarity = this._indexPool(this.cc98Pool.cards);
    }

    _defaultState() {
      return {
        mode: 'infinite', // 'infinite' | 'cc98'
        level: 1,
        xp: 0,
        wealth: 10000,
        totalDraws: 0,
        totalPacks: 0,
        decomposedCount: 0,
        singleNStreak: 0,
        rarityCounts: { N: 0, R: 0, SR: 0, SSR: 0, Mystery: 0, Activity: 0 },
        collection: {}, // id -> { card, count, obtainedAt }
        achievements: [],
        oidc: {
          issuer: 'https://openid.cc98.org',
          clientId: '',
          redirectUri: (window.location.origin && window.location.origin !== 'null')
            ? window.location.origin + '/callback'
            : 'http://localhost:8000/callback',
          scopes: 'openid profile cc98-card.read',
        },
      };
    }

    _loadState() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return this._defaultState();
        const parsed = JSON.parse(raw);
        const def = this._defaultState();
        return {
          ...def,
          ...parsed,
          rarityCounts: { ...def.rarityCounts, ...(parsed.rarityCounts || {}) },
          oidc: { ...def.oidc, ...(parsed.oidc || {}) },
        };
      } catch {
        return this._defaultState();
      }
    }

    _purgeNonCC98Cards() {
      let changed = false;
      for (const [id, entry] of Object.entries(this.state.collection)) {
        if (!entry || !entry.card || entry.card.source !== 'cc98') {
          delete this.state.collection[id];
          changed = true;
        }
      }
      if (changed) this.save();
    }

    save() {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
      } catch {
        // ignore quota errors
      }
    }

    resetSave() {
      this.state = this._defaultState();
      this.save();
    }

    setMode(mode) {
      this.state.mode = mode === 'cc98' ? 'cc98' : 'infinite';
      this.save();
    }

    addXp(amount) {
      this.state.xp += amount;
      let leveledUp = false;
      while (this.state.xp >= xpForLevel(this.state.level)) {
        this.state.xp -= xpForLevel(this.state.level);
        this.state.level += 1;
        leveledUp = true;
      }
      return leveledUp;
    }

    dailyCheckin() {
      this.state.wealth += 2500;
      this.save();
      return 2500;
    }

    canAfford(pack) {
      if (this.state.mode === 'infinite') return true;
      return this.state.wealth >= pack.cost;
    }

    getPoolTierCoverage() {
      const ownedByRarity = { Mystery: 0, Activity: 0, SSR: 0, SR: 0, R: 0, N: 0 };
      Object.values(this.state.collection).forEach(({ card }) => {
        if (ownedByRarity[card.rarity] !== undefined) {
          ownedByRarity[card.rarity] += 1;
        }
      });
      return global.GameData.RARITY_ORDER.map((rarity) => ({
        rarity,
        owned: ownedByRarity[rarity] || 0,
        poolTotal: (this.cc98ByRarity[rarity] || []).length,
      }));
    }

    openPack(packId) {
      const pack = global.GameData.PACKS.find((p) => p.id === packId);
      if (!pack) return { ok: false, error: '未找到对应卡包' };
      if (!this.cc98Pool.cards || this.cc98Pool.cards.length === 0) {
        return { ok: false, error: '当前卡池为空，请先导入 CC98 卡池 JSON 文件' };
      }
      if (this.state.level < pack.unlockLevel) {
        return { ok: false, error: `需要达到 Lv.${pack.unlockLevel} 才能解锁该卡包` };
      }
      if (!this.canAfford(pack)) {
        return { ok: false, error: `模拟财富值不足（需要 ${pack.cost}），可点击签到或切换“无限爽抽”模式` };
      }

      if (this.state.mode === 'cc98') {
        this.state.wealth -= pack.cost;
      }

      const results = [];
      const highTiers = ['SR', 'SSR', 'Mystery', 'Activity'];
      const rolledRarities = [];

      for (let i = 0; i < pack.count; i++) {
        rolledRarities.push(rollExactRarity(pack.rates, this.cc98ByRarity));
      }

      // 严格还原 CC98 保底 SR：仅当整包无任何 SR+ 时，将最后一张保底替换为 SR（不额外抬高 SSR/Mystery 爆率）
      if (
        pack.pityMin === 'SR' &&
        !rolledRarities.some((r) => highTiers.includes(r)) &&
        this.cc98ByRarity.SR &&
        this.cc98ByRarity.SR.length > 0
      ) {
        rolledRarities[rolledRarities.length - 1] = 'SR';
      }

      for (let i = 0; i < rolledRarities.length; i++) {
        const rarity = rolledRarities[i];
        const rawCard = pick(this.cc98ByRarity[rarity]);
        const card = toCC98Card(rawCard);
        const existing = this.state.collection[card.id];
        const isNew = !existing;

        if (existing) {
          existing.count += 1;
        } else {
          this.state.collection[card.id] = {
            card,
            count: 1,
            obtainedAt: Date.now(),
          };
        }

        this.state.totalDraws += 1;
        this.state.rarityCounts[rarity] = (this.state.rarityCounts[rarity] || 0) + 1;

        if (pack.count === 1) {
          this.state.singleNStreak = rarity === 'N' ? this.state.singleNStreak + 1 : 0;
        }

        const xpGain = (global.GameData.RARITY_INFO[rarity] || global.GameData.RARITY_INFO.N).xp;
        this.addXp(xpGain);

        results.push({ card, isNew });
      }

      this.state.totalPacks += 1;
      const unlockedAchievements = this._evaluateAchievements(results);
      this.save();

      return {
        ok: true,
        pack,
        results,
        unlockedAchievements,
      };
    }

    decomposeCard(cardId, amount = 1) {
      const entry = this.state.collection[cardId];
      if (!entry || entry.count <= 1) return { ok: false, error: '至少需要保留 1 张图鉴卡牌' };
      const removable = Math.min(amount, entry.count - 1);
      const info = global.GameData.RARITY_INFO[entry.card.rarity] || global.GameData.RARITY_INFO.N;
      const gainedWealth = info.dust * removable;
      entry.count -= removable;
      this.state.wealth += gainedWealth;
      this.state.decomposedCount += removable;
      this.addXp(removable * 2);
      const unlockedAchievements = this._evaluateAchievements([]);
      this.save();
      return { ok: true, removable, gainedWealth, unlockedAchievements };
    }

    decomposeDuplicateNR() {
      let totalRemoved = 0;
      let totalWealth = 0;
      for (const entry of Object.values(this.state.collection)) {
        const r = entry.card.rarity;
        if ((r === 'N' || r === 'R') && entry.count > 1) {
          const removable = entry.count - 1;
          const dust = global.GameData.RARITY_INFO[r].dust;
          entry.count = 1;
          totalRemoved += removable;
          totalWealth += removable * dust;
        }
      }
      if (totalRemoved === 0) {
        return { ok: false, error: '当前没有多余的 N / R 重复卡牌可分解' };
      }
      this.state.wealth += totalWealth;
      this.state.decomposedCount += totalRemoved;
      this.addXp(totalRemoved * 2);
      const unlockedAchievements = this._evaluateAchievements([]);
      this.save();
      return { ok: true, totalRemoved, totalWealth, unlockedAchievements };
    }

    _evaluateAchievements(results) {
      const newlyUnlocked = [];
      const unlocked = new Set(this.state.achievements);
      const uniqueCount = Object.keys(this.state.collection).length;
      const s = this.state;

      const highGoldenInPack = results.filter(
        (r) => r.card.rarity === 'SSR' || r.card.rarity === 'Mystery'
      ).length;

      const ssrPoolTotal = (this.cc98ByRarity.SSR || []).length;
      const ownedSsrCount = Object.values(s.collection).filter(
        (e) => e.card.rarity === 'SSR'
      ).length;

      const checks = {
        first_rip: s.totalPacks >= 1,
        hundred_draws: s.totalDraws >= 100,
        five_hundred_draws: s.totalDraws >= 500,
        first_ssr: (s.rarityCounts.SSR || 0) >= 1,
        double_gold: highGoldenInPack >= 2,
        first_mystery: (s.rarityCounts.Mystery || 0) >= 1,
        all_n_streak: s.singleNStreak >= 10,
        collector_50: uniqueCount >= 50,
        collector_200: uniqueCount >= 200,
        collector_1000: uniqueCount >= 1000,
        ssr_complete: ssrPoolTotal > 0 && ownedSsrCount >= ssrPoolTotal,
        decompose_master: s.decomposedCount >= 20,
      };

      for (const ach of global.GameData.ACHIEVEMENTS) {
        if (!unlocked.has(ach.id) && checks[ach.id]) {
          s.achievements.push(ach.id);
          s.wealth += ach.rewardWealth;
          this.addXp(ach.rewardXp);
          newlyUnlocked.push(ach);
        }
      }

      return newlyUnlocked;
    }

    updateOidcConfig(oidc) {
      this.state.oidc = { ...this.state.oidc, ...oidc };
      this.save();
    }

    async buildPkceAuthorizeUrl() {
      const { issuer, clientId, redirectUri, scopes } = this.state.oidc;
      const verifierBytes = new Uint8Array(32);
      crypto.getRandomValues(verifierBytes);
      const codeVerifier = btoa(String.fromCharCode(...verifierBytes))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');

      let codeChallenge = codeVerifier;
      let method = 'plain';
      if (window.crypto && window.crypto.subtle) {
        const digest = await crypto.subtle.digest(
          'SHA-256',
          new TextEncoder().encode(codeVerifier)
        );
        codeChallenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
          .replace(/\+/g, '-')
          .replace(/\//g, '_')
          .replace(/=+$/, '');
        method = 'S256';
      }

      const params = new URLSearchParams({
        client_id: clientId || 'YOUR_CLIENT_ID',
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: scopes || 'openid profile',
        code_challenge: codeChallenge,
        code_challenge_method: method,
        state: Math.random().toString(36).slice(2, 12),
      });

      return {
        authorizeUrl: `${issuer.replace(/\/$/, '')}/connect/authorize?${params.toString()}`,
        codeVerifier,
        codeChallenge,
        method,
      };
    }
  }

  global.GameEngine = new GameEngine();
  global.xpForLevel = xpForLevel;
})(window);
