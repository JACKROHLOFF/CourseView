/// <reference types="vite/client" />

declare module "*.css?inline" {
  const content: string;
  export default content;
}

declare module "*?script" {
  const scriptPath: string;
  export default scriptPath;
}

declare module "*.html?raw" {
  const html: string;
  export default html;
}
