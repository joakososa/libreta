// Vite's "?raw" imports: the file's text (used for docs/openapi.yaml in test/contract.ts).
declare module "*?raw" {
  const content: string;
  export default content;
}
