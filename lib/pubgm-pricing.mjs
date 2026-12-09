export function pubgmSeasonMultiplier(endValue, multipliers) {
  const end = endValue ? new Date(endValue).getTime() : NaN;
  if (!Number.isFinite(end)) throw new Error("管理員尚未設定這項服務的賽季結束時間。");
  const remainingMs = end - Date.now();
  if (remainingMs <= 5 * 24 * 60 * 60 * 1000) throw new Error("距離賽季結束不足 5 天，已停止接受新的付費代打訂單。");
  const days = remainingMs / (24 * 60 * 60 * 1000);
  const key = days > 30 ? "over30" : days > 14 ? "15to30" : days > 7 ? "7to14" : "6to5";
  const multiplier = Number(multipliers?.[key]);
  if (!Number.isFinite(multiplier) || multiplier < 1) throw new Error("賽季倍率設定無效，請聯絡管理員。");
  return { daysRemaining: Math.ceil(days), multiplier, bucket: key };
}
export function calculatePubgmQuote(type, boost, pricing) {
  const multipliers = pricing?.season_multipliers || {};
  const season = pubgmSeasonMultiplier(type === "rank" ? pricing.rank_season_end : pricing.peak_season_end, multipliers);
  let base, units, description, packageName;
  if (type === "rank") {
    const ranks = ["熱血青銅","不屈白銀","英勇黃金","堅韌鉑金","不朽星鑽","榮耀皇冠","王牌","無敵戰神"];
    const rankScore = (prefix) => {
      const rank = String(boost?.[prefix + "Rank"] || "");
      const rankIndex = ranks.indexOf(rank);
      if (rankIndex < 0) return null;
      if (rank === "無敵戰神" && prefix === "target") {
        return { score: 130, label: "無敵戰神" };
      }
      if (rank === "王牌" || rank === "無敵戰神") {
        const stars = Number(boost?.[prefix + "Stars"]);
        if (!Number.isInteger(stars) || stars < 1 || stars > 100) return null;
        const tierBase = rank === "王牌" ? 30 : 130;
        return { score: tierBase + stars - 1, label: rank + " " + stars + " 星" };
      }
      const subtiers = ["V","IV","III","II","I"];
      const subtier = String(boost?.[prefix + "Subtier"] || "");
      const subIndex = subtiers.indexOf(subtier);
      if (subIndex < 0) return null;
      return { score: rankIndex * 5 + subIndex, label: rank + " " + subtier };
    };
    const current = rankScore("current");
    const target = rankScore("target");
    if (!current || !target || target.score <= current.score) throw new Error("請確認目前段位及目標段位；目標必須高於目前段位，王牌及無敵戰神星數需為 1 至 100 的整數。");
    units = target.score - current.score;
    base = Number(pricing.rank_base_per_tier);
    description = "目前段位：" + current.label + " → 目標段位：" + target.label + "（相差 " + units + " 個小階／星級單位）";
    packageName = current.label + " → " + target.label;
  } else if (type === "peak") {
    const from = Number(boost?.currentPoints), to = Number(boost?.targetPoints);
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to <= from || to > 100000) throw new Error("請輸入有效的目前積分與較高的目標積分。");
    units = Math.ceil((to - from) / 100);
    base = Number(pricing.peak_base_per_100);
    description = "目前積分：" + from + " → 目標積分：" + to + "（相差 " + (to-from) + " 分，按 " + units + " 個 100 分單位計算）";
    packageName = from + " → " + to + " 分";
  } else throw new Error("代打服務類型無效。");
  if (!Number.isFinite(base) || base < 0) throw new Error("基礎價格設定無效。");
  const price = Math.round(base * units * season.multiplier * 100) / 100;
  return { price, units, basePrice:base, multiplier:season.multiplier, daysRemaining:season.daysRemaining, description, packageName };
}
