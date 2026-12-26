import { build, defineConfig, type Plugin, type PluginOption } from "vite";
import react from "@vitejs/plugin-react";
import { crx, type CrxPlugin } from "@crxjs/vite-plugin";
import manifest, { earlySkinScript } from "./manifest.config";

/** CRXJS normally inserts an async module loader ahead of each content script. */
function classicSkinEntry(): CrxPlugin {
  let root: string;
  return {
    name: "courseview:classic-skin-entry",
    enforce: "post",
    configResolved(config) {
      root = config.root;
    },
    transformCrxManifest(manifest) {
      manifest.content_scripts = manifest.content_scripts?.filter((script) => !script.js?.includes(earlySkinScript.js[0]));
      return manifest;
    },
    async renderCrxManifest(manifest) {
      const result = await build({
        configFile: false,
        root,
        publicDir: false,
        resolve: { alias: { "@": `${root}/src` } },
        build: {
          lib: { entry: earlySkinScript.js[0], name: "CourseViewSkin", formats: ["iife"] },
          write: false,
          reportCompressedSize: false,
        },
      });
      const outputs = Array.isArray(result) ? result : [result];
      const [output] = outputs;
      if (outputs.length !== 1 || !("output" in output) || output.output.length !== 1) {
        throw new Error("Expected a single Brightspace skin script.");
      }
      const [script] = output.output;
      if (script.type !== "chunk" || script.imports.length || script.dynamicImports.length) {
        throw new Error("The early Brightspace skin must be a self-contained classic script.");
      }
      const fileName = "skin-start.js";
      this.emitFile({ type: "asset", fileName, source: script.code });
      manifest.content_scripts = [{ ...earlySkinScript, js: [fileName] }, ...(manifest.content_scripts ?? [])];
      return manifest;
    },
  };
}

/**
 * @crxjs/vite-plugin 2.4 still returns `build.rollupOptions` from its config
 * hook. Under Vite 8 (Rolldown) that makes Vite warn that both
 * `rollupOptions` and `rolldownOptions` were set, and ignore the plugin's
 * `preserveEntrySignatures`. Move the plugin's options to `rolldownOptions`.
 */
function rolldownCompat(option: PluginOption): PluginOption {
  if (Array.isArray(option)) {
    return option.map(rolldownCompat);
  }
  const plugin = option as Plugin | null | false | undefined;
  if (!plugin || typeof plugin !== "object" || typeof plugin.config !== "function") {
    return option;
  }
  const original = plugin.config;
  return {
    ...plugin,
    async config(config, env) {
      const result = await original.call(this, config, env);
      const build = result && typeof result === "object" ? result.build : undefined;
      if (build?.rollupOptions) {
        const { rollupOptions, ...rest } = build;
        result!.build = {
          ...rest,
          rolldownOptions: { ...rest.rolldownOptions, ...rollupOptions },
        };
      }
      return result;
    },
  };
}

export function createCourseViewConfig(variantManifest = manifest) {
return defineConfig({
  plugins: [react(), rolldownCompat(crx({ manifest: variantManifest })), classicSkinEntry()],
  resolve: {
    alias: {
      "@": "/src",
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    chunkSizeWarningLimit: 1500,
    // Chrome will not reuse a preloaded chrome-extension:// module
    // ("cross-world extension resource mismatch"), so the hint only
    // double-fetches and fills chrome://extensions Errors.
    modulePreload: false,
  },
});
}

export default createCourseViewConfig();
