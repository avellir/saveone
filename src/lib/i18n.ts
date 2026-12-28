import type { Language } from "@/types/game";

export interface Copy {
  editionBadge: string;
  heroTitle: string;
  heroSubtitle: string;
  menuContinue: string;
  menuNew: string;
  menuDeathmatch: string;
  menuDeathmatchResults: string;
  menuSkipToYear: string;
  menuRankings: string;
  menuYourPicks: string;
  backToMenu: string;
  didYouKnow: string;
  tutorialText: string;
  continueBtn: string;
  fastMode: string;
  fastModeHint: string;
  saveBtn: string;
  savedBadge: string;
  yourPick: string;
  previousYear: string;
  muteMusic: string;
  unmuteMusic: string;
  songVolume: string;
  globalRankings: string;
  clickToContinue: string;
  intermission: string;
  nextYearIn: string;
  skipToYearTitle: string;
  skipToYearSubtitle: string;
  yourPicksTitle: string;
  yourPicksSubtitle: string;
  saveMyResults: string;
  exportingPoster: string;
  deathmatchCtaTitle: string;
  deathmatchCtaDesc: string;
  startDeathmatch: string;
  needMorePicks: string;
  deathmatchTitle: string;
  roundLabel: string;
  leftStanding: string;
  keepThisSong: string;
  previousMatchup: string;
  clearAll: string;
  winnerLabel: string;
  yourResults: string;
  keptLabel: string;
  eliminatedLabel: string;
  globalDeathmatchRankings: string;
  completedDeathmatches: string;
  bestOfEachDecade: string;
  yearByYear: string;
  forecast: string;
  playerVotes: string;
  noVotes: string;
  totalPicks: string;
  yourVoteTag: string;
  showMoreSongs: string;
  hideExtraSongs: string;
  auditionHint: string;
  demoAudioBadge: string;
  playAgain: string;
  picksCount: (n: number, total: number) => string;
  confirmNewRun: string;
  creditLine: string;
  fullSongLabel: string;
}

const RU: Copy = {
  editionBadge: "ALL SNG HITS · 1990–2026",
  heroTitle: "SNG MUSIC",
  heroSubtitle: "Спаси один главный хит каждого года — с 1990 по 2026",
  menuContinue: "ПРОДОЛЖИТЬ",
  menuNew: "НОВАЯ ИГРА",
  menuDeathmatch: "DEATHMATCH",
  menuDeathmatchResults: "ИТОГИ DEATHMATCH",
  menuSkipToYear: "ВЫБРАТЬ ГОД",
  menuRankings: "РЕЙТИНГ",
  menuYourPicks: "ТВОИ ХИТЫ",
  backToMenu: "МЕНЮ",
  didYouKnow: "ЗНАЕТЕ ЛИ ВЫ?",
  tutorialText:
    "Кликните, чтобы пропустить превью. Удерживайте кнопку мыши, чтобы быстро пролистать без звука. Когда появятся все 10 карточек, нажмите на обложку для прослушивания и выберите «Спасти». Пробел — пауза.",
  continueBtn: "ПРОДОЛЖИТЬ",
  fastMode: "Быстрый режим",
  fastModeHint: "Показать все карточки сразу и пропустить отсчёт между годами.",
  saveBtn: "СПАСТИ",
  savedBadge: "СПАСЕНО",
  yourPick: "ТВОЙ ВЫБОР",
  previousYear: "Предыдущий год",
  muteMusic: "Выключить звук",
  unmuteMusic: "Включить звук",
  songVolume: "Громкость",
  globalRankings: "ОБЩИЙ РЕЙТИНГ",
  clickToContinue: "НАЖМИТЕ, ЧТОБЫ ПРОДОЛЖИТЬ",
  intermission: "СЛЕДУЮЩИЙ ГОД",
  nextYearIn: "Приготовьтесь...",
  skipToYearTitle: "ВЫБРАТЬ ГОД",
  skipToYearSubtitle: "Перейдите к любому году с 1990 по 2026",
  yourPicksTitle: "ТВОИ ХИТЫ",
  yourPicksSubtitle: "Сохранённая история главных хитов СНГ",
  saveMyResults: "СКАЧАТЬ ПОСТЕР",
  exportingPoster: "СОЗДАНИЕ ПОСТЕРА...",
  deathmatchCtaTitle: "DEATHMATCH · ПОСЛЕДНИЙ ГЕРОЙ",
  deathmatchCtaDesc:
    "Все выбранные тобой хиты сойдутся в дуэлях 1 на 1. Выбирай лучший, пока не останется один абсолютный победитель.",
  startDeathmatch: "НАЧАТЬ DEATHMATCH",
  needMorePicks: "Спасите хотя бы 2 песни, чтобы запустить Deathmatch.",
  deathmatchTitle: "ПОСЛЕДНИЙ ГЕРОЙ",
  roundLabel: "РАУНД",
  leftStanding: "ОСТАЛОСЬ",
  keepThisSong: "ОСТАВИТЬ ЭТОТ ТРЕК",
  previousMatchup: "Предыдущая пара",
  clearAll: "Сбросить всё",
  winnerLabel: "ТВОЙ АБСОЛЮТНЫЙ ХИТ СНГ",
  yourResults: "ИСТОРИЯ ДУЭЛЕЙ",
  keptLabel: "ОСТАВЛЕН",
  eliminatedLabel: "ВЫБЫЛ",
  globalDeathmatchRankings: "DEATHMATCH · ДОЛЯ ОЧКОВ",
  completedDeathmatches: "завершённых турниров",
  bestOfEachDecade: "ЛУЧШИЕ ПО ДЕСЯТИЛЕТИЯМ",
  yearByYear: "ПО ГОДАМ (1990–2026)",
  forecast: "Прогноз",
  playerVotes: "Голоса игроков",
  noVotes: "Пока нет голосов",
  totalPicks: "голосов",
  yourVoteTag: "Твой голос",
  showMoreSongs: "Показать ещё 3 трека",
  hideExtraSongs: "Свернуть",
  auditionHint: "Клик — пропустить · Удержание — пропустить всё · Пробел — пауза",
  demoAudioBadge: "Демо-синт (добавьте 20с MP3 в public/media/clips)",
  playAgain: "ИГРАТЬ СНОВА",
  picksCount: (n, total) => `${n} из ${total} лет`,
  confirmNewRun: "Начать новую игру? Текущие выборы и Deathmatch будут сброшены.",
  creditLine: "SAVE ONE · SNG EDITION",
  fullSongLabel: "Полная",
};

const UA: Copy = {
  editionBadge: "ALL SNG HITS · 1990–2026",
  heroTitle: "SNG MUSIC",
  heroSubtitle: "Збережи один головний хіт кожного року — з 1990 по 2026",
  menuContinue: "ПРОДОВЖИТИ",
  menuNew: "НОВА ГРА",
  menuDeathmatch: "DEATHMATCH",
  menuDeathmatchResults: "ПІДСУМКИ DEATHMATCH",
  menuSkipToYear: "ОБРАТИ РІК",
  menuRankings: "РЕЙТИНГ",
  menuYourPicks: "ТВОЇ ХІТИ",
  backToMenu: "МЕНЮ",
  didYouKnow: "ЧИ ЗНАЛИ ВИ?",
  tutorialText:
    "Клікніть, щоб пропустити прев'ю. Утримуйте кнопку миші, щоб швидко відкрити всі картки без звуку. Коли з'являться всі 10 треків, натисніть на обкладинку для прослуховування та оберіть «Зберегти». Пробіл — пауза.",
  continueBtn: "ПРОДОВЖИТИ",
  fastMode: "Швидкий режим",
  fastModeHint: "Показати всі картки одразу та пропустити відлік між роками.",
  saveBtn: "ЗБЕРЕГТИ",
  savedBadge: "ЗБЕРЕЖЕНО",
  yourPick: "ТВІЙ ВИБІР",
  previousYear: "Попередній рік",
  muteMusic: "Вимкнути звук",
  unmuteMusic: "Увімкнути звук",
  songVolume: "Гучність",
  globalRankings: "ЗАГАЛЬНИЙ РЕЙТИНГ",
  clickToContinue: "НАТИСНІТЬ, ЩОБ ПРОДОВЖИТИ",
  intermission: "НАСТУПНИЙ РІК",
  nextYearIn: "Приготуйтеся...",
  skipToYearTitle: "ОБРАТИ РІК",
  skipToYearSubtitle: "Перейдіть до будь-якого року з 1990 по 2026",
  yourPicksTitle: "ТВОЇ ХІТИ",
  yourPicksSubtitle: "Збережена колекція головних хітів",
  saveMyResults: "ЗАВАНТАЖИТИ ПОСТЕР",
  exportingPoster: "СТВОРЕННЯ ПОСТЕРА...",
  deathmatchCtaTitle: "DEATHMATCH · ОСТАННІЙ ГЕРОЙ",
  deathmatchCtaDesc:
    "Усі твої збережені треки зійдуться у дуелях 1 на 1. Обирай сильніший, доки не залишиться один абсолютний переможець.",
  startDeathmatch: "ПОЧАТИ DEATHMATCH",
  needMorePicks: "Збережіть щонайменше 2 пісні, щоб запустити Deathmatch.",
  deathmatchTitle: "ОСТАННІЙ ГЕРОЙ",
  roundLabel: "РАУНД",
  leftStanding: "ЗАЛИШИЛОСЬ",
  keepThisSong: "ЗАЛИШИТИ ЦЕЙ ТРЕК",
  previousMatchup: "Попередня пара",
  clearAll: "Скинути все",
  winnerLabel: "ТВІЙ АБСОЛЮТНИЙ ХІТ",
  yourResults: "ІСТОРІЯ ДУЕЛЕЙ",
  keptLabel: "ЗАЛИШЕНО",
  eliminatedLabel: "ВИБУВ",
  globalDeathmatchRankings: "DEATHMATCH · ЧАСТКА БАЛІВ",
  completedDeathmatches: "завершених турнірів",
  bestOfEachDecade: "НАЙКРАЩІ ЗА ДЕСЯТИЛІТТЯМИ",
  yearByYear: "ПО РОКАХ (1990–2026)",
  forecast: "Прогноз",
  playerVotes: "Голоси гравців",
  noVotes: "Голосів поки немає",
  totalPicks: "голосів",
  yourVoteTag: "Твій голос",
  showMoreSongs: "Показати ще 3 треки",
  hideExtraSongs: "Згорнути",
  auditionHint: "Клік — пропустити · Утримання — пропустити все · Пробіл — пауза",
  demoAudioBadge: "Демо-синт (додайте 20с MP3 у public/media/clips)",
  playAgain: "ГРАТИ ЗНОВУ",
  picksCount: (n, total) => `${n} з ${total} років`,
  confirmNewRun: "Почати нову гру? Поточні вибори та Deathmatch буде скинуто.",
  creditLine: "SAVE ONE · SNG EDITION",
  fullSongLabel: "Повна",
};

const EN: Copy = {
  editionBadge: "ALL SNG HITS · 1990–2026",
  heroTitle: "SNG MUSIC",
  heroSubtitle: "Save one iconic CIS hit from every year, 1990 to 2026",
  menuContinue: "CONTINUE",
  menuNew: "NEW",
  menuDeathmatch: "DEATHMATCH",
  menuDeathmatchResults: "DEATHMATCH RESULTS",
  menuSkipToYear: "SKIP TO YEAR",
  menuRankings: "RANKINGS",
  menuYourPicks: "YOUR PICKS",
  backToMenu: "MENU",
  didYouKnow: "DID YOU KNOW?",
  tutorialText:
    "Click to skip a preview. Hold left click to skip silently. Once all 10 cards appear, click any cover to play or pause. Choose Save to keep that song. Space pauses.",
  continueBtn: "CONTINUE",
  fastMode: "Fast Mode",
  fastModeHint: "Show all cards and skip year animations and countdowns.",
  saveBtn: "SAVE",
  savedBadge: "SAVED",
  yourPick: "YOUR PICK",
  previousYear: "Previous year",
  muteMusic: "Mute music",
  unmuteMusic: "Unmute music",
  songVolume: "Song volume",
  globalRankings: "GLOBAL RANKINGS",
  clickToContinue: "CLICK TO CONTINUE",
  intermission: "INTERMISSION",
  nextYearIn: "Get ready...",
  skipToYearTitle: "SKIP TO YEAR",
  skipToYearSubtitle: "Jump to any year from 1990 to 2026",
  yourPicksTitle: "YOUR PICKS",
  yourPicksSubtitle: "Your saved timeline of CIS / SNG anthems",
  saveMyResults: "SAVE MY RESULTS",
  exportingPoster: "GENERATING POSTER...",
  deathmatchCtaTitle: "DEATHMATCH · LAST ONE STANDING",
  deathmatchCtaDesc:
    "Your top pick from each year gets shuffled into head-to-head rounds. Keep choosing until only one song is left standing.",
  startDeathmatch: "START DEATHMATCH",
  needMorePicks: "Save at least 2 songs to start Deathmatch.",
  deathmatchTitle: "LAST ONE STANDING",
  roundLabel: "ROUND",
  leftStanding: "LEFT STANDING",
  keepThisSong: "KEEP THIS SONG",
  previousMatchup: "Previous matchup",
  clearAll: "Clear All",
  winnerLabel: "YOUR ULTIMATE SNG ANTHEM",
  yourResults: "YOUR RESULTS",
  keptLabel: "KEPT",
  eliminatedLabel: "ELIMINATED",
  globalDeathmatchRankings: "DEATHMATCH · SHARE OF POINTS",
  completedDeathmatches: "completed deathmatches",
  bestOfEachDecade: "BEST OF EACH DECADE",
  yearByYear: "YEAR BY YEAR (1990–2026)",
  forecast: "Forecast",
  playerVotes: "Player votes",
  noVotes: "No votes yet",
  totalPicks: "picks",
  yourVoteTag: "Your vote",
  showMoreSongs: "Show 3 more voted songs",
  hideExtraSongs: "Show less",
  auditionHint: "Click to skip · Hold click to skip silently · Space pauses",
  demoAudioBadge: "Synth preview (add 20s MP3 in public/media/clips)",
  playAgain: "PLAY AGAIN",
  picksCount: (n, total) => `${n} of ${total} years`,
  confirmNewRun: "Start a fresh run? Your current picks and Deathmatch will be cleared.",
  creditLine: "SAVE ONE · SNG EDITION",
  fullSongLabel: "Full",
};

export const DICTIONARY: Record<Language, Copy> = { ru: RU, ua: UA, en: EN };
