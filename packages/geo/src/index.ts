// @quagga/geo — pure plane geometry in metres. No React, no database, no
// domain vocabulary (docs/specifications/12-camp-layout-editor.md;
// docs/technical-spec/21-gis-spatial-data-research.md): it knows rectangles,
// circles, rings and frames, and nothing about tents, camps or who may see
// them. Policy — what counts as a warning, who may edit — is @quagga/core.
//
//   types ──▶ geo ──▶ core ──▶ db · ui · auth ──▶ apps
export * from "./vec";
export * from "./snap";
export * from "./transform";
export * from "./polygon";
export * from "./shapes";
export * from "./clip";
export * from "./collide";
