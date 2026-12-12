<script lang="ts">
  import { Button, HorizontalSlider, SubKeyframe, TextBox } from '@legitminh/keyflow';
  import { untrack } from 'svelte';
  import type { Project } from './project.svelte';

  /**
   * The editor's "stream" menu (S): which stream is being edited, and the project's streams and
   * folders. Its tools act on the menu's target: the cursor's stream, or a stream or folder picked
   * from the list. A stream's instrument is one of the app's (editor.config.ts) or the project's own,
   * which come from sample packs.
   */
  let { project, run, disabled = false }: {
    project: Project;
    /** Runs a command on the editor (saves, redraws). */
    run: (command: () => void, options?: { playing?: boolean }) => void;
    disabled?: boolean;
  } = $props();
  const { editor } = untrack(() => project);

  const info = $derived.by(() => {
    void project.version;
    const node = editor.targetNode();
    const pad = (depth: number) => '  '.repeat(depth);
    return {
      node: { id: node.id, name: node.name, kind: node.kind, hidden: !!node.hidden, muted: !!node.muted, volume: node.volume ?? 1, instrument: node.instrument },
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
  const sounds = $derived.by(() => {
    void project.version;
    const { id, instrument } = info.node;
    const all = editor.audio.instruments();
    const entry = (value: string | undefined, label: string) => (
      { id: `sound:${value ?? ''}`, label: `${label}${instrument === value ? ' ✓' : ''}`, on_select: () => run(() => editor.setInstrument(id, value)) });
    return {
      name: instrument === undefined ? 'default' : all.find((item) => item.id === instrument)?.name ?? `${instrument} (missing)`,
      list: [entry(undefined, 'default'), ...all.map((item) => entry(item.id, `${item.name}${item.host ? '' : ' (project)'}`))],
      own: all.filter((item) => !item.host).map((item) => ({ id: `remove:${item.id}`, label: item.name, on_select: () => run(() => editor.audio.remove(item.id)) })),
    };
  });
  let packInput = $state<HTMLInputElement>();
  let address = $state('');
  const target = () => (info.node.kind === 'stream' ? info.node.id : undefined);
  let name = $state('');
  $effect(() => { name = info.node.name; });
</script>

<SubKeyframe label="stream" enterTrigger="s" {disabled} class="toolbar-menu editor-streams-menu">
  {#snippet triggerContent()}stream: {info.current}{/snippet}
  {#snippet children()}
    <div class="stream-menu" data-target={info.node.id} data-kind={info.node.kind}>
      <span class="stream-current" data-field="target">current: {info.node.kind === 'folder' ? `folder ${info.node.name}` : info.node.name}</span>
      <SubKeyframe label="stream" items={info.list} class="stream-list" />
      {#if info.node.kind === 'stream'}
        <SubKeyframe label="instrument" items={sounds.list} class="stream-instrument">
          {#snippet triggerContent()}instrument: {sounds.name}{/snippet}
        </SubKeyframe>
      {/if}
      <!-- A pack (zip), or one recording; from a file it is kept in the project, from an address it stays there. -->
      <SubKeyframe label="add samples" class="stream-samples">
        {#snippet children(menu)}
          <Button on_close={() => packInput?.click()}>from a file (zip, wav, mp3, flac, ogg)</Button>
          <span>from an address</span>
          <div class="sample-address"><TextBox bind:value={address} label="sample pack address" placeholder="https://…" rows={1} wrap="off" singleLine spellcheck={false} /></div>
          <Button disabled={!address.trim()} on_close={() => { void project.addSamplesFrom(address, target()); address = ''; menu.exit(); }}>load</Button>
          {#if sounds.own.length}<SubKeyframe label="remove" items={sounds.own} />{/if}
        {/snippet}
      </SubKeyframe>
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
      <Button on_close={() => run(() => editor.toggleMuted(), { playing: true })}
        ><span aria-hidden="true">{info.node.muted ? '🔇' : '🔈'}</span><span class="visually-hidden">{info.node.muted ? 'unmute' : 'mute'}</span></Button>
      <div class="stream-volume">
        <span>volume {Math.round(info.node.volume * 100)}%</span>
        <HorizontalSlider label={`${info.node.name} volume`} value={info.node.volume} min={0} max={1} step={0.05}
          valueText={(value) => `${Math.round(value * 100)} percent`} onchange={(value) => run(() => editor.setVolume(value), { playing: true })} class="speed-slider" />
      </div>
    </div>
  {/snippet}
</SubKeyframe>

<input class="visually-hidden" type="file" accept=".zip,.wav,.mp3,.flac,.ogg,.oga,application/zip,audio/*" tabindex="-1" aria-hidden="true" data-field="samples"
  bind:this={packInput} onchange={(event) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (file && !disabled) void project.addSamples(file, target());
  }} />

<style>
  .stream-menu { display: flex; flex-direction: column; align-items: flex-start; gap: .25rem; }
  .stream-current { font-weight: bold; }
  .sample-address { --textbox-width: min(40ch, 80vw); }
  .stream-volume { display: flex; flex-direction: column; gap: .25rem; min-width: 12rem; }
  :global(.stream-list) :global(button), :global(.stream-relocate) :global(button) { white-space: pre; }
</style>
