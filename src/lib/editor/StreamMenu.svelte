<script lang="ts">
  import { Button, HorizontalSlider, SubKeyframe, TextBox } from '@legitminh/keyflow';
  import type { Editor } from './model';

  /**
   * The editor's "stream" menu (S): which stream is being edited, and the project's streams and
   * folders. Its tools act on the menu's target: the cursor's stream, or a stream or folder picked
   * from the list. `version` changes after every command, so the menu reads the editor afresh.
   */
  let { editor, version, run, disabled = false }: {
    editor: Editor;
    version: number;
    /** Runs a command on the editor (saves, redraws). */
    run: (command: () => void) => void;
    disabled?: boolean;
  } = $props();

  const info = $derived.by(() => {
    void version;
    const node = editor.targetNode();
    const pad = (depth: number) => '  '.repeat(depth);
    return {
      node: { id: node.id, name: node.name, kind: node.kind, hidden: !!node.hidden, muted: !!node.muted, volume: node.volume ?? 1 },
      current: editor.find(editor.cursor.stream)?.node.name ?? editor.cursor.stream,
      confirm: editor.confirmDelete === node.id,
      list: editor.nodes().map(({ node: n, depth }) => ({
        id: `pick:${n.id}`,
        label: `${pad(depth)}${n.kind === 'folder' ? '▾ ' : ''}${n.name}${n.id === editor.cursor.stream ? ' ✓' : ''}${n.hidden ? ' (hidden)' : ''}${n.muted ? ' (muted)' : ''}`,
        on_select: () => run(() => editor.pick(n.id)),
      })),
      parents: editor.parentsFor().map(({ node: n, depth }) => ({
        id: `move:${n.id}`,
        label: `${pad(depth)}▾ ${n.name}`,
        on_select: () => run(() => editor.relocateNode(n.id)),
      })),
    };
  });
  let name = $state('');
  $effect(() => { name = info.node.name; });
</script>

<SubKeyframe label="stream" enterTrigger="s" {disabled} class="toolbar-menu editor-streams-menu">
  {#snippet triggerContent()}stream: {info.current}{/snippet}
  {#snippet children()}
    <div class="stream-menu" data-target={info.node.id} data-kind={info.node.kind}>
      <span class="stream-current" data-field="target">current: {info.node.kind === 'folder' ? `folder ${info.node.name}` : info.node.name}</span>
      <SubKeyframe label="stream" items={info.list} class="stream-list" />
      <div class="stream-rename">
        <TextBox bind:value={name} label={`rename ${info.node.name}`} placeholder="name" rows={1} wrap="off" singleLine
          onexit={(value) => run(() => editor.rename(value, info.node.id))} />
      </div>
      <Button on_close={() => run(() => editor.moveNode(-1))}>move up</Button>
      <Button on_close={() => run(() => editor.moveNode(1))}>move down</Button>
      <Button on_close={() => run(() => editor.enfolder())}>en-folder</Button>
      <Button on_close={() => run(() => editor.defolder())}>de-folder</Button>
      <Button on_close={() => run(() => editor.addFolder())}>add folder</Button>
      <Button on_close={() => run(() => editor.addStream())}>add stream</Button>
      <SubKeyframe label="relocate" items={info.parents} class="stream-relocate" />
      <Button on_close={() => run(() => editor.toggleHidden())}>{info.node.hidden ? 'show' : 'hide'}</Button>
      <Button on_close={() => run(() => editor.deleteNode())}>{info.confirm ? 'delete (press again)' : 'delete'}</Button>
      <Button on_close={() => run(() => editor.toggleMuted())}
        ><span aria-hidden="true">{info.node.muted ? '🔇' : '🔈'}</span><span class="visually-hidden">{info.node.muted ? 'unmute' : 'mute'}</span></Button>
      <div class="stream-volume">
        <span>volume {Math.round(info.node.volume * 100)}%</span>
        <HorizontalSlider label={`${info.node.name} volume`} value={info.node.volume} min={0} max={1} step={0.05}
          valueText={(value) => `${Math.round(value * 100)} percent`} onchange={(value) => run(() => editor.setVolume(value))} class="speed-slider" />
      </div>
    </div>
  {/snippet}
</SubKeyframe>

<style>
  .stream-menu { display: flex; flex-direction: column; align-items: flex-start; gap: .25rem; }
  .stream-current { font-weight: bold; }
  .stream-volume { display: flex; flex-direction: column; gap: .25rem; min-width: 12rem; }
  :global(.stream-list) :global(button), :global(.stream-relocate) :global(button) { white-space: pre; }
</style>
