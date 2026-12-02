/**
 * Side-effect stylesheet imports have no TypeScript type of their own, so
 * `emitDeclarationOnly` needs this ambient module.
 * see packages/ui/src/index.ts
 */
declare module "*.css";
