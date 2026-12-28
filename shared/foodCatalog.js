// Standard Japanese food reference table (approximate per standard serving).
export const FOOD_DATABASE = [
  // 主食
  {
    id: 'brown_rice', name: '玄米ごはん', category: '主食', unitLabel: '茶碗1杯 (150g)',
    keywords: ['玄米', 'ご飯', 'ごはん', 'rice', 'brown'],
    nutrients: { calories: 228, protein: 4.2, fat: 1.5, carbs: 51.3, sugar: 49.2, fiber: 2.1, salt: 0.0, satFat: 0.34, calcium: 11, iron: 0.9, vitA: 0, vitB1: 0.24, vitB2: 0.03, vitC: 0 }
  },
  {
    id: 'white_rice', name: '白米ごはん', category: '主食', unitLabel: '茶碗1杯 (150g)',
    keywords: ['白米', 'ご飯', 'ごはん', 'ライス', 'rice'],
    nutrients: { calories: 234, protein: 3.8, fat: 0.5, carbs: 55.7, sugar: 53.4, fiber: 2.3, salt: 0.0, satFat: 0.15, calcium: 5, iron: 0.2, vitA: 0, vitB1: 0.03, vitB2: 0.02, vitC: 0 }
  },
  {
    id: 'whole_wheat_bread', name: '全粒粉トースト', category: '主食', unitLabel: '1枚 (60g)',
    keywords: ['パン', '全粒粉', 'トースト', 'bread', 'toast'],
    nutrients: { calories: 152, protein: 5.8, fat: 2.3, carbs: 28.4, sugar: 24.2, fiber: 4.2, salt: 0.7, satFat: 0.55, calcium: 24, iron: 1.3, vitA: 2, vitB1: 0.14, vitB2: 0.05, vitC: 0 }
  },
  {
    id: 'white_bread', name: '食パン（6枚切り）', category: '主食', unitLabel: '1枚 (60g)',
    keywords: ['食パン', 'トースト', 'パン'],
    nutrients: { calories: 158, protein: 5.3, fat: 2.6, carbs: 28.0, sugar: 25.5, fiber: 2.5, salt: 0.8, satFat: 0.9, calcium: 17, iron: 0.4, vitA: 5, vitB1: 0.05, vitB2: 0.04, vitC: 0 }
  },
  {
    id: 'onigiri_salmon', name: 'おにぎり（紅鮭）', category: '主食', unitLabel: '1個 (110g)',
    keywords: ['おにぎり', 'おむすび', '鮭', 'onigiri'],
    nutrients: { calories: 182, protein: 4.9, fat: 1.2, carbs: 38.4, sugar: 36.9, fiber: 1.5, salt: 1.1, satFat: 0.22, calcium: 12, iron: 0.4, vitA: 14, vitB1: 0.05, vitB2: 0.06, vitC: 1 }
  },
  {
    id: 'onigiri_tunamayo', name: 'おにぎり（ツナマヨ）', category: '主食', unitLabel: '1個 (115g)',
    keywords: ['おにぎり', 'ツナマヨ', 'コンビニ'],
    nutrients: { calories: 236, protein: 5.1, fat: 6.4, carbs: 39.2, sugar: 37.7, fiber: 1.5, salt: 1.2, satFat: 0.95, calcium: 9, iron: 0.4, vitA: 12, vitB1: 0.04, vitB2: 0.04, vitC: 0 }
  },
  {
    id: 'zaru_soba', name: 'ざるそば', category: '主食', unitLabel: '1人前',
    keywords: ['そば', '蕎麦', 'soba'],
    nutrients: { calories: 318, protein: 12.6, fat: 2.1, carbs: 61.8, sugar: 58.1, fiber: 3.7, salt: 2.4, satFat: 0.4, calcium: 32, iron: 1.6, vitA: 8, vitB1: 0.22, vitB2: 0.09, vitC: 2 }
  },
  {
    id: 'kake_udon', name: 'かけうどん', category: '主食', unitLabel: '1杯',
    keywords: ['うどん', 'udon'],
    nutrients: { calories: 312, protein: 8.5, fat: 1.1, carbs: 65.8, sugar: 63.4, fiber: 2.4, salt: 4.3, satFat: 0.25, calcium: 38, iron: 0.7, vitA: 15, vitB1: 0.07, vitB2: 0.06, vitC: 3 }
  },

  // 主菜（魚・肉・大豆・卵）
  {
    id: 'grilled_salmon', name: '焼き鮭（塩鮭）', category: '主菜', unitLabel: '1切れ (85g)',
    keywords: ['鮭', 'しゃけ', 'サーモン', '焼き魚', 'salmon'],
    nutrients: { calories: 168, protein: 20.8, fat: 9.1, carbs: 0.3, sugar: 0.3, fiber: 0.0, salt: 1.3, satFat: 1.85, calcium: 18, iron: 0.6, vitA: 48, vitB1: 0.16, vitB2: 0.18, vitC: 2 }
  },
  {
    id: 'grilled_mackerel', name: 'サバの塩焼き', category: '主菜', unitLabel: '1切れ (90g)',
    keywords: ['サバ', '鯖', '焼き魚', 'mackerel'],
    nutrients: { calories: 248, protein: 19.2, fat: 18.8, carbs: 0.3, sugar: 0.3, fiber: 0.0, salt: 1.4, satFat: 4.6, calcium: 22, iron: 1.2, vitA: 24, vitB1: 0.12, vitB2: 0.34, vitC: 1 }
  },
  {
    id: 'sashimi_assort', name: 'お刺身盛り合わせ', category: '主菜', unitLabel: '1人前 (110g)',
    keywords: ['刺身', 'さしみ', '魚', 'まぐろ', 'sashimi'],
    nutrients: { calories: 165, protein: 24.5, fat: 6.2, carbs: 1.8, sugar: 1.5, fiber: 0.3, salt: 1.2, satFat: 1.4, calcium: 19, iron: 1.5, vitA: 38, vitB1: 0.14, vitB2: 0.15, vitC: 3 }
  },
  {
    id: 'grilled_chicken_breast', name: 'ハーブグリルチキン（鶏むね）', category: '主菜', unitLabel: '1人前 (120g)',
    keywords: ['チキン', '鶏むね', 'サラダチキン', '鶏肉', 'chicken'],
    nutrients: { calories: 174, protein: 29.4, fat: 5.2, carbs: 0.8, sugar: 0.8, fiber: 0.0, salt: 1.0, satFat: 1.18, calcium: 9, iron: 0.5, vitA: 22, vitB1: 0.12, vitB2: 0.14, vitC: 2 }
  },
  {
    id: 'karaage', name: '鶏の唐揚げ', category: '主菜', unitLabel: '4個 (120g)',
    keywords: ['唐揚げ', 'からあげ', 'フライドチキン', 'karaage'],
    nutrients: { calories: 348, protein: 21.2, fat: 24.5, carbs: 11.4, sugar: 11.0, fiber: 0.4, salt: 1.8, satFat: 5.4, calcium: 15, iron: 0.9, vitA: 46, vitB1: 0.11, vitB2: 0.19, vitC: 4 }
  },
  {
    id: 'pork_shogayaki', name: '豚の生姜焼き', category: '主菜', unitLabel: '1人前',
    keywords: ['生姜焼き', '豚肉', 'pork'],
    nutrients: { calories: 362, protein: 22.8, fat: 24.6, carbs: 10.5, sugar: 9.4, fiber: 1.1, salt: 2.2, satFat: 7.8, calcium: 18, iron: 1.1, vitA: 18, vitB1: 0.78, vitB2: 0.22, vitC: 8 }
  },
  {
    id: 'hamburg_steak', name: 'デミグラスハンバーグ', category: '主菜', unitLabel: '1人前 (160g)',
    keywords: ['ハンバーグ', 'hamburg'],
    nutrients: { calories: 425, protein: 22.4, fat: 29.2, carbs: 17.6, sugar: 16.0, fiber: 1.6, salt: 2.5, satFat: 10.2, calcium: 38, iron: 2.1, vitA: 44, vitB1: 0.18, vitB2: 0.24, vitC: 6 }
  },
  {
    id: 'natto', name: '納豆', category: '主菜', unitLabel: '1パック (45g)',
    keywords: ['納豆', 'なっとう', 'natto'],
    nutrients: { calories: 92, protein: 7.6, fat: 4.6, carbs: 5.8, sugar: 2.7, fiber: 3.1, salt: 0.6, satFat: 0.68, calcium: 42, iron: 1.5, vitA: 0, vitB1: 0.04, vitB2: 0.26, vitC: 0 }
  },
  {
    id: 'soft_boiled_egg', name: '半熟ゆで卵・味玉', category: '主菜', unitLabel: '1個 (55g)',
    keywords: ['卵', 'ゆで卵', '味玉', 'たまご', 'egg'],
    nutrients: { calories: 82, protein: 6.8, fat: 5.6, carbs: 0.6, sugar: 0.6, fiber: 0.0, salt: 0.5, satFat: 1.65, calcium: 28, iron: 1.0, vitA: 82, vitB1: 0.03, vitB2: 0.21, vitC: 0 }
  },
  {
    id: 'tamagoyaki', name: 'だし巻き卵', category: '主菜', unitLabel: '2切れ (70g)',
    keywords: ['卵焼き', 'だし巻き', '玉子焼き'],
    nutrients: { calories: 112, protein: 7.4, fat: 7.2, carbs: 3.8, sugar: 3.8, fiber: 0.0, salt: 0.9, satFat: 1.9, calcium: 32, iron: 1.1, vitA: 92, vitB1: 0.04, vitB2: 0.24, vitC: 0 }
  },
  {
    id: 'hiyayakko', name: '冷奴（絹ごし豆腐）', category: '主菜', unitLabel: '1小鉢 (150g)',
    keywords: ['豆腐', '冷奴', 'tofu'],
    nutrients: { calories: 94, protein: 8.1, fat: 5.0, carbs: 3.6, sugar: 2.8, fiber: 0.8, salt: 0.5, satFat: 0.78, calcium: 115, iron: 1.3, vitA: 6, vitB1: 0.14, vitB2: 0.06, vitC: 2 }
  },

  // 副菜・汁物
  {
    id: 'miso_soup_tofu_wakame', name: '豆腐とわかめの味噌汁', category: '汁物', unitLabel: '1杯',
    keywords: ['味噌汁', 'みそ汁', '汁', 'miso'],
    nutrients: { calories: 58, protein: 4.1, fat: 2.1, carbs: 5.8, sugar: 4.3, fiber: 1.5, salt: 1.4, satFat: 0.32, calcium: 68, iron: 0.9, vitA: 24, vitB1: 0.05, vitB2: 0.06, vitC: 3 }
  },
  {
    id: 'tonjiru', name: '具だくさん豚汁', category: '汁物', unitLabel: '1杯',
    keywords: ['豚汁', 'とんじる', '味噌汁'],
    nutrients: { calories: 146, protein: 7.8, fat: 7.4, carbs: 11.8, sugar: 8.9, fiber: 2.9, salt: 1.7, satFat: 2.2, calcium: 64, iron: 1.2, vitA: 145, vitB1: 0.22, vitB2: 0.09, vitC: 11 }
  },
  {
    id: 'spinach_ohitashi', name: 'ほうれん草のおひたし', category: '副菜', unitLabel: '1小鉢 (75g)',
    keywords: ['ほうれん草', 'おひたし', '青菜', 'spinach'],
    nutrients: { calories: 32, protein: 2.6, fat: 0.9, carbs: 4.1, sugar: 1.8, fiber: 2.3, salt: 0.6, satFat: 0.14, calcium: 58, iron: 1.8, vitA: 315, vitB1: 0.06, vitB2: 0.14, vitC: 24 }
  },
  {
    id: 'avocado_veggie_salad', name: 'アボカドと彩り野菜のサラダ', category: '副菜', unitLabel: '1ボウル',
    keywords: ['アボカド', 'サラダ', 'トマト', 'レタス', 'salad', 'avocado'],
    nutrients: { calories: 178, protein: 3.4, fat: 14.8, carbs: 10.6, sugar: 5.4, fiber: 5.2, salt: 0.5, satFat: 2.35, calcium: 38, iron: 1.1, vitA: 165, vitB1: 0.12, vitB2: 0.18, vitC: 36 }
  },
  {
    id: 'steamed_broccoli', name: 'ブロッコリー（蒸し・茹で）', category: '副菜', unitLabel: '1小鉢 (80g)',
    keywords: ['ブロッコリー', 'broccoli', '野菜'],
    nutrients: { calories: 30, protein: 3.4, fat: 0.4, carbs: 4.5, sugar: 1.0, fiber: 3.5, salt: 0.1, satFat: 0.07, calcium: 40, iron: 0.9, vitA: 64, vitB1: 0.09, vitB2: 0.14, vitC: 96 }
  },
  {
    id: 'green_salad', name: 'グリーンサラダ（和風ドレッシング）', category: '副菜', unitLabel: '1皿',
    keywords: ['サラダ', '野菜サラダ', 'salad'],
    nutrients: { calories: 64, protein: 1.5, fat: 3.8, carbs: 6.4, sugar: 4.2, fiber: 2.2, salt: 0.7, satFat: 0.55, calcium: 32, iron: 0.6, vitA: 118, vitB1: 0.06, vitB2: 0.05, vitC: 24 }
  },
  {
    id: 'hijiki_nimono', name: 'ひじきと大豆の煮物', category: '副菜', unitLabel: '1小鉢 (70g)',
    keywords: ['ひじき', '煮物', '海藻'],
    nutrients: { calories: 78, protein: 4.2, fat: 3.1, carbs: 9.8, sugar: 5.6, fiber: 4.2, salt: 1.0, satFat: 0.48, calcium: 128, iron: 2.4, vitA: 76, vitB1: 0.04, vitB2: 0.07, vitC: 1 }
  },
  {
    id: 'kinpira_gobo', name: 'きんぴらごぼう', category: '副菜', unitLabel: '1小鉢 (65g)',
    keywords: ['きんぴら', 'ごぼう'],
    nutrients: { calories: 86, protein: 1.4, fat: 3.2, carbs: 13.6, sugar: 10.2, fiber: 3.4, salt: 0.9, satFat: 0.45, calcium: 32, iron: 0.5, vitA: 110, vitB1: 0.03, vitB2: 0.03, vitC: 2 }
  },
  {
    id: 'mozuku_su', name: 'もずく酢', category: '副菜', unitLabel: '1カップ (70g)',
    keywords: ['もずく', '海藻', '酢の物'],
    nutrients: { calories: 18, protein: 0.4, fat: 0.1, carbs: 4.4, sugar: 3.0, fiber: 1.4, salt: 0.8, satFat: 0.0, calcium: 16, iron: 0.3, vitA: 8, vitB1: 0.01, vitB2: 0.02, vitC: 1 }
  },

  // 一品料理・外食
  {
    id: 'tonkotsu_chashu_ramen', name: '豚骨チャーシューメン（味玉入り）', category: '一品料理', unitLabel: '1杯',
    keywords: ['ラーメン', '豚骨', 'チャーシューメン', 'ramen', 'noodle'],
    nutrients: { calories: 742, protein: 31.8, fat: 36.4, carbs: 69.5, sugar: 66.2, fiber: 3.3, salt: 5.8, satFat: 13.4, calcium: 96, iron: 2.3, vitA: 98, vitB1: 0.52, vitB2: 0.38, vitC: 4 }
  },
  {
    id: 'shoyu_ramen', name: '醤油ラーメン', category: '一品料理', unitLabel: '1杯',
    keywords: ['醤油ラーメン', 'ラーメン', '中華そば'],
    nutrients: { calories: 512, protein: 20.5, fat: 14.2, carbs: 72.4, sugar: 69.4, fiber: 3.0, salt: 5.4, satFat: 4.8, calcium: 62, iron: 1.8, vitA: 64, vitB1: 0.32, vitB2: 0.24, vitC: 3 }
  },
  {
    id: 'half_fried_rice', name: '半チャーハン', category: '主食', unitLabel: '1皿 (160g)',
    keywords: ['チャーハン', '炒飯', '半チャーハン', 'fried rice'],
    nutrients: { calories: 368, protein: 9.2, fat: 13.8, carbs: 50.4, sugar: 48.8, fiber: 1.6, salt: 2.1, satFat: 3.45, calcium: 26, iron: 0.9, vitA: 56, vitB1: 0.14, vitB2: 0.14, vitC: 3 }
  },
  {
    id: 'curry_rice', name: 'ビーフカレーライス', category: '一品料理', unitLabel: '1皿',
    keywords: ['カレー', 'カレーライス', 'curry'],
    nutrients: { calories: 762, protein: 19.6, fat: 24.8, carbs: 112.4, sugar: 107.6, fiber: 4.8, salt: 3.4, satFat: 8.6, calcium: 48, iron: 2.2, vitA: 175, vitB1: 0.18, vitB2: 0.19, vitC: 16 }
  },
  {
    id: 'gyudon', name: '牛丼（並盛）', category: '一品料理', unitLabel: '1杯',
    keywords: ['牛丼', 'ぎゅうどん', 'gyudon'],
    nutrients: { calories: 652, protein: 20.4, fat: 21.2, carbs: 92.6, sugar: 89.8, fiber: 2.8, salt: 2.7, satFat: 7.4, calcium: 28, iron: 1.7, vitA: 12, vitB1: 0.13, vitB2: 0.17, vitC: 4 }
  },
  {
    id: 'oyakodon', name: '親子丼', category: '一品料理', unitLabel: '1杯',
    keywords: ['親子丼', '丼'],
    nutrients: { calories: 624, protein: 28.6, fat: 14.8, carbs: 91.2, sugar: 88.9, fiber: 2.3, salt: 3.1, satFat: 4.1, calcium: 62, iron: 2.1, vitA: 165, vitB1: 0.16, vitB2: 0.38, vitC: 5 }
  },
  {
    id: 'pasta_bolognese', name: 'ミートソースパスタ', category: '一品料理', unitLabel: '1皿',
    keywords: ['パスタ', 'スパゲッティ', 'ミートソース', 'pasta'],
    nutrients: { calories: 638, protein: 23.4, fat: 17.6, carbs: 93.4, sugar: 87.2, fiber: 6.2, salt: 2.9, satFat: 5.4, calcium: 54, iron: 2.6, vitA: 142, vitB1: 0.24, vitB2: 0.21, vitC: 14 }
  },
  {
    id: 'sushi_set', name: '握り寿司（8貫盛り）', category: '一品料理', unitLabel: '1人前',
    keywords: ['寿司', 'すし', 'お寿司', 'sushi'],
    nutrients: { calories: 478, protein: 24.8, fat: 7.6, carbs: 75.4, sugar: 73.8, fiber: 1.6, salt: 2.8, satFat: 1.7, calcium: 34, iron: 1.8, vitA: 52, vitB1: 0.18, vitB2: 0.19, vitC: 2 }
  },
  {
    id: 'gyoza', name: '焼き餃子（6個）', category: '主菜', unitLabel: '1皿 (6個)',
    keywords: ['餃子', 'ぎょうざ', 'gyoza'],
    nutrients: { calories: 276, protein: 10.2, fat: 13.8, carbs: 27.4, sugar: 25.2, fiber: 2.2, salt: 1.5, satFat: 3.9, calcium: 36, iron: 1.1, vitA: 34, vitB1: 0.21, vitB2: 0.12, vitC: 9 }
  },

  // 間食・乳製品・果物・ドリンク
  {
    id: 'plain_yogurt', name: 'プレーンヨーグルト（無糖）', category: '乳製品・間食', unitLabel: '1カップ (100g)',
    keywords: ['ヨーグルト', 'yogurt'],
    nutrients: { calories: 62, protein: 3.6, fat: 3.0, carbs: 4.9, sugar: 4.9, fiber: 0.0, salt: 0.1, satFat: 1.9, calcium: 120, iron: 0.0, vitA: 33, vitB1: 0.04, vitB2: 0.14, vitC: 1 }
  },
  {
    id: 'soy_milk', name: '無調整豆乳', category: '乳製品・間食', unitLabel: '1本 (200ml)',
    keywords: ['豆乳', 'soy'],
    nutrients: { calories: 92, protein: 7.2, fat: 4.0, carbs: 6.2, sugar: 5.8, fiber: 0.4, salt: 0.0, satFat: 0.58, calcium: 30, iron: 2.4, vitA: 0, vitB1: 0.06, vitB2: 0.04, vitC: 0 }
  },
  {
    id: 'protein_shake', name: 'ホエイプロテイン（水割り）', category: '乳製品・間食', unitLabel: '1杯',
    keywords: ['プロテイン', 'protein'],
    nutrients: { calories: 116, protein: 21.5, fat: 1.6, carbs: 3.8, sugar: 3.6, fiber: 0.2, salt: 0.3, satFat: 0.9, calcium: 135, iron: 0.6, vitA: 90, vitB1: 0.35, vitB2: 0.38, vitC: 32 }
  },
  {
    id: 'banana', name: 'バナナ', category: '果物・間食', unitLabel: '1本 (100g)',
    keywords: ['バナナ', '果物', 'フルーツ', 'banana'],
    nutrients: { calories: 93, protein: 1.1, fat: 0.2, carbs: 22.5, sugar: 21.4, fiber: 1.1, salt: 0.0, satFat: 0.06, calcium: 6, iron: 0.3, vitA: 5, vitB1: 0.05, vitB2: 0.04, vitC: 16 }
  },
  {
    id: 'kiwi', name: 'キウイフルーツ', category: '果物・間食', unitLabel: '1個 (100g)',
    keywords: ['キウイ', '果物', 'フルーツ'],
    nutrients: { calories: 51, protein: 1.0, fat: 0.2, carbs: 13.4, sugar: 10.8, fiber: 2.6, salt: 0.0, satFat: 0.03, calcium: 30, iron: 0.3, vitA: 7, vitB1: 0.01, vitB2: 0.02, vitC: 71 }
  },
  {
    id: 'mixed_nuts', name: '素焼きミックスナッツ', category: '果物・間食', unitLabel: '1袋 (25g)',
    keywords: ['ナッツ', 'アーモンド', '間食', 'nuts'],
    nutrients: { calories: 156, protein: 4.6, fat: 13.8, carbs: 4.9, sugar: 2.6, fiber: 2.3, salt: 0.0, satFat: 1.45, calcium: 38, iron: 0.9, vitA: 1, vitB1: 0.08, vitB2: 0.16, vitC: 0 }
  },
  {
    id: 'cafe_latte', name: 'カフェラテ（無糖）', category: '乳製品・間食', unitLabel: '1杯 (240ml)',
    keywords: ['カフェラテ', 'コーヒー', '牛乳', 'latte'],
    nutrients: { calories: 108, protein: 5.4, fat: 6.1, carbs: 7.9, sugar: 7.9, fiber: 0.0, salt: 0.2, satFat: 3.85, calcium: 176, iron: 0.1, vitA: 62, vitB1: 0.06, vitB2: 0.24, vitC: 1 }
  },
  {
    id: 'shortcake', name: '苺のショートケーキ', category: '果物・間食', unitLabel: '1カット',
    keywords: ['ケーキ', 'スイーツ', 'ショートケーキ', 'cake'],
    nutrients: { calories: 344, protein: 4.6, fat: 21.8, carbs: 33.2, sugar: 32.1, fiber: 1.1, salt: 0.2, satFat: 13.2, calcium: 52, iron: 0.5, vitA: 185, vitB1: 0.04, vitB2: 0.11, vitC: 19 }
  }
];
