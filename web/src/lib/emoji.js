import emojis from "./emoji.json";

export const emojiFor = (name) => emojis[name] ?? "";
