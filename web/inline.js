// A Bun macro: it runs while bundling and its return value is pasted into the code.

export function bundle(file) {
  const result = Bun.spawnSync([
    "bun",
    "build",
    `${import.meta.dir}/${file}`,
    "--target=browser",
    "--format=iife",
    "--minify",
  ]);
  return result.stdout.toString();
}
