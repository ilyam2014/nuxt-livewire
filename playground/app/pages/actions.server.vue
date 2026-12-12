<script setup lang="ts">
const visits = state(0)
const clicks = state(0)
const saves = state(0)
const previews = state(0)
const note = state('')
const renders = state(0)

onRendering(() => { renders.value++ })

function initialize(amount: number) {
  visits.value += amount
}

function clearNote() {
  note.value = ''
  $refs.secondary.add(1)
}

const track = action(() => {
  clicks.value++
  dispatch('tracked', clicks.value)
  js(() => { $refs.primary.add(1) })
}, { render: false })

const save = action(async () => {
  await new Promise(resolve => setTimeout(resolve, 350))
  saves.value++
}, { parallel: true })

const preview = action(async () => {
  await new Promise(resolve => setTimeout(resolve, 25))
  previews.value++
}, { parallel: true })

const logView = action(() => {
  dispatch('viewed')
}, { render: false, parallel: true })
</script>

<template>
  <main class="actions-example" v-init="initialize(1)">
    <h1>Server actions</h1>
    <p v-offline>Offline mode</p>
    <p v-offline.remove>Connected</p>
    <p>Visits: {{ visits }} · Renders: {{ renders }} · Clicks: {{ clicks }}</p>
    <label v-offline.class="'muted'">Note <input v-model="note"></label>
    <button v-offline.attr="'disabled'" v-confirm="'Clear note?'" @click="clearNote">Clear</button>
    <button v-confirm.prompt="'Type YES|YES'" @click="track">Track</button>
    <button @click="logView">Log view</button>
    <h2>Child components</h2>
    <button @click="$refs.primary.add(2)">Add two</button>
    <ActionCounter ref="primary" />
    <ActionCounter ref="secondary" />
    <h2>Parallel actions</h2>
    <button @click="save">Save</button>
    <button @click="preview">Preview</button>
    <span v-if="$request.pending">Pending</span>
    <p v-if="$request.error" role="alert">{{ $request.error }}</p>
    <p>Saves: {{ saves }} · Previews: {{ previews }}</p>
    <h2>DOM ownership</h2>
    <div id="widget" v-ignore>Initial render: {{ renders }}</div>
    <div id="panel" v-ignore.self :title="String(renders)">Panel render: {{ renders }}</div>
  </main>
</template>

<style scoped>
.actions-example button, .actions-example input {
  font: inherit;
  padding: .5rem .75rem;
  margin-right: .5rem;
  border: 1px solid #aebfb4;
  border-radius: .5rem;
}
.actions-example button {
  background: #224e3e;
  color: white;
  cursor: pointer;
}
.actions-example .muted {
  opacity: .6;
}
.actions-example output {
  display: inline-block;
  margin-right: 1rem;
}
</style>
