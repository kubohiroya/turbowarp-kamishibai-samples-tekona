import {t} from './i18n.js';

const englishNames = {
  ryoshi: 'Fisherman',
  sato: 'Village Lad',
  utabito: 'Young Poet',
  hataori: 'Master Weaver',
  kokufu: 'Provincial Official',
  gunji: 'District Chief’s Son',
  miyako: 'Nobleman from the Capital',
  sakimori: 'Young Border Guard',
};

export function suitorName(person) {
  return t(person.displayName, englishNames[person.id] ?? person.displayName);
}

// Summaries of research-notes.md, sections 1–5. The suitors are fictional.
export const suitorProfiles = {
  ryoshi: {
    character: t(
      '日焼けした豪快な漁師。舟から手児奈に「この入江でいちばんの魚を、毎朝とどけよう」と声をかけます。',
      'A bold, sun-tanned fisherman. From his boat he calls out to Tekona, “I’ll bring you the finest fish in the inlet every morning!”',
    ),
    history: t(
      '真間の入江では網を使った漁が行われていました。『万葉集』巻3・433には、手児奈が入江で玉藻を刈る姿が詠まれています。',
      'People fished with nets in Mama Inlet. Poem 433 in Book 3 of the Man’yōshū depicts Tekona gathering seaweed there.',
    ),
  },
  sato: {
    character: t(
      '元気で正直な農民の若者。満面の笑みで「毎日、水がめを運ぶのを手伝います！」と申し出ます。',
      'A cheerful, honest young farmer. With a broad smile, he offers, “I’ll help you carry your water jar every day!”',
    ),
    history: t(
      '『万葉集』巻9・1808には、真間の井に水をくみに通う手児奈が詠まれています。里での暮らしをもとに、水くみを手伝う場面を考えました。',
      'Poem 1808 in Book 9 of the Man’yōshū describes Tekona fetching water at the well of Mama. Village life inspired this scene of a young man offering to help.',
    ),
  },
  utabito: {
    character: t(
      '歌に思いを込めるロマンチスト。目を閉じて、五・七・五・七・七の歌で手児奈に気持ちを伝えます。',
      'A romantic who puts his feelings into verse. He closes his eyes and recites a poem for Tekona in a 5-7-5-7-7 rhythm.',
    ),
    history: t(
      '求婚の際に歌を贈る習わしがありました。男女が集まって歌を交わす「歌垣（うたがき）」の様子も『万葉集』に詠まれています。',
      'It was customary to send poems when proposing marriage. The Man’yōshū also describes utagaki, gatherings where young men and women exchanged songs.',
    ),
  },
  hataori: {
    character: t(
      '手先が器用で物静かな若者。自分で織った布を広げ、「あなたのために、いちばん美しい布を織りました」と伝えます。',
      'A quiet young man with skilled hands. He unfolds a bolt of cloth and says, “I wove my finest cloth for you.”',
    ),
    history: t(
      '麻の繊維をつないで糸を作り、機（はた）で布を織っていました。『万葉集』巻3・431には、手児奈が身につけた「倭文幡（しつはた）の帯」が登場します。',
      'Weavers spun hemp fibers into thread and wove cloth on looms. Poem 431 in Book 3 of the Man’yōshū mentions Tekona’s patterned shitsuhata sash.',
    ),
  },
  kokufu: {
    character: t(
      'まじめで几帳面な役人。少し緊張しながら「あなたを一生お支えいたします」と約束します。',
      'A serious, meticulous official. A little nervous, he promises, “I’ll support you all my life.”',
    ),
    history: t(
      '都から派遣された国司は、国府で下総国を治めました。役人の衣の色は位で決まり、この人物の深緑の袍（ほう）は六位の色です。',
      'Governors sent from the capital ruled Shimōsa from the provincial seat. Officials wore robes in the colors of their ranks. His dark green robe signifies the sixth rank.',
    ),
  },
  gunji: {
    character: t(
      '地元の有力者の息子で、少しいばりたがり。「わが家の田は、この葛飾でいちばん広いぞ」と胸を張ります。',
      'The boastful son of a powerful local family. He puffs out his chest and declares, “Our rice fields are the largest in Katsushika!”',
    ),
    history: t(
      '郡を治める郡司には、地元の有力者が任じられました。葛飾でとれた米「葛飾早稲」も『万葉集』に詠まれています。',
      'Powerful local figures were appointed to govern districts. The Man’yōshū mentions Katsushika Wase, an early-ripening rice grown in Katsushika.',
    ),
  },
  miyako: {
    character: t(
      '都から来た、派手好きで自信たっぷりの貴族。「都の屋敷も、絹の着物も、ぜんぶあなたのもの」と申し出ます。',
      'A flashy, confident nobleman from the capital. “My mansion in the capital and all my silk robes will be yours!” he offers.',
    ),
    history: t(
      '奈良時代には、役人の位によって着る衣の色が決まっていました。この人物は五位の貴族という設定で、浅緋の袍（ほう）を着ています。',
      'In the Nara period, officials wore colors that reflected their rank. This character is a fifth-rank nobleman, so he wears a pale scarlet robe.',
    ),
  },
  sakimori: {
    character: t(
      '旅立ちを前に、決意と不安が入り交じる若者。「あなたの暮らすこの国を、守ってくる。帰ったら、妻になってくれないか」と尋ねます。',
      'Determined but anxious as he prepares to depart, he asks, “I go to guard this land where you live. When I return, will you marry me?”',
    ),
    history: t(
      '東国から九州の守りにつくために送り出された人を防人（さきもり）といいます。『万葉集』巻20には下総国の防人の歌も残っています。',
      'Men sent from eastern Japan to defend Kyushu were called sakimori. Book 20 of the Man’yōshū includes poems by these guards from Shimōsa.',
    ),
  },
};
