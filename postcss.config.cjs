// Both Vite builds share the renderer's pixel-based type scale. Scale text only,
// leaving hit targets, window geometry, third-party widgets and icons alone.
module.exports = {
  plugins: [
    {
      postcssPlugin: "cowork-typography",
      Once(root) {
        const file = root.source?.input.file?.replaceAll("\\", "/");
        if (!file?.includes("/src/renderer/") || file.includes("/node_modules/")) return;
        root.walkRules((rule) => {
          const mono = rule.nodes.some(
            (node) =>
              node.type === "decl" &&
              (node.prop === "font-family" || node.prop === "font") &&
              node.value.includes("--font-mono"),
          );
          for (const decl of rule.nodes) {
            if (decl.type !== "decl" || !["font", "font-size"].includes(decl.prop)) continue;
            // A font shorthand can also contain a line height. Only replace its size.
            const scale = mono ? "--cw-mono-scale" : "--cw-ui-scale";
            decl.value = decl.value.replace(
              /(^|\s)(\d+(?:\.\d+)?px)(?=\s|\/|$)/,
              (match, space, size) =>
                parseFloat(size) < 9 ? match : `${space}calc(${size} * var(${scale}, 1))`,
            );
          }
        });
      },
    },
  ],
};
