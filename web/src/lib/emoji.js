import emojis from "../data/emoji.json";

export const emojiFor = (name) => emojis[name] ?? "";
