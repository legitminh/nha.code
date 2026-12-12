import { init } from '@legitminh/nha.code.editor';
import engine from '@legitminh/nha.code.editor/engine.wasm?url';

let loading: Promise<typeof import('./EditorPane.svelte').default> | undefined;

/** The editor and its engine (WebAssembly), loaded once, when the editor is first shown. */
export function loadEditor() {
  loading ??= Promise.all([import('./EditorPane.svelte'), init(engine)]).then(([pane]) => pane.default)
    .catch((cause) => { loading = undefined; throw cause; });
  return loading;
}
