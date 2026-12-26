<script lang="ts">
  import { app } from '../state.svelte';

  let { embedded = false }: { embedded?: boolean } = $props();

  const circuit = $derived(app.selection?.kind === 'circuit' ? app.selection.name : null);
</script>

<div class="attr-pane {embedded ? 'embedded' : ''}" role="region" aria-label="Attributes">
  {#if circuit}
    <div class="attr-header">Circuit: {circuit}</div>
    <table class="attr-table">
      <tbody>
        <tr>
          <th scope="row">Circuit Name</th>
          <td>{circuit}</td>
        </tr>
        <tr>
          <th scope="row">Shared Label</th>
          <td></td>
        </tr>
        <tr>
          <th scope="row">Shared Label Facing</th>
          <td>East</td>
        </tr>
        <tr>
          <th scope="row">Shared Label Font</th>
          <td>SansSerif Plain 12</td>
        </tr>
      </tbody>
    </table>
  {/if}
</div>

<style>
  .attr-pane {
    flex: 1;
    min-height: 0;
    position: relative;
    background: #f0f0f0;
    border-left: 1px solid #828790;
    border-bottom: 1px solid #828790;
    overflow: auto;
  }

  .attr-pane.embedded {
    border-left: 0;
    border-bottom: 0;
  }

  .attr-header {
    height: 16px;
    line-height: 15px;
    text-align: center;
    font-family: Tahoma, 'Segoe UI', Verdana, sans-serif;
    font-size: 12.5px;
    font-weight: 700;
    color: #000000;
    background: #f0f0f0;
    border-bottom: 1px solid #828790;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .attr-table {
    width: 100%;
    border-collapse: separate;
    border-spacing: 0;
    table-layout: fixed;
    background: #ffffff;
    border-right: 1px solid #808080;
  }

  .attr-table th,
  .attr-table td {
    height: 20px;
    padding: 0 2px 2px 0;
    margin: 0;
    border-bottom: 1px solid #808080;
    font-family: Tahoma, 'Segoe UI', Verdana, sans-serif;
    font-size: 11px;
    font-weight: 400;
    line-height: 15px;
    color: #000000;
    text-align: left;
    vertical-align: middle;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .attr-table th {
    width: 122px;
    border-right: 1px solid #808080;
  }

  .attr-table td {
    width: auto;
  }
</style>
