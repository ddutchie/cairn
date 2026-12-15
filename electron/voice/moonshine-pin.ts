/** The Moonshine model listening runs on. No Electron imports: the voice worker uses it too. */
export const MOONSHINE_MODEL = "onnx-community/moonshine-base-ONNX";
/** The exact commit downloaded, so the model can't change under us. transformers.js checks nothing else. */
export const MOONSHINE_REVISION = "b1e9b6aae3c3c7298f10c3798393fdf38e8fbbad";
