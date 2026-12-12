<script setup lang="ts">
const version = state(1)
const updates = state(0)
const visible = state(true)

function refresh() {
  updates.value++
}
function change() {
  version.value = version.value === 1 ? 2 : 1
}
function toggle() {
  visible.value = !visible.value
}
</script>

<template>
  <main class="loading">
    <h1>Loading server components</h1>
    <p>Parent updates: {{ updates }}</p>
    <button @click="refresh">Refresh parent</button>
    <button @click="change">Change input</button>
    <button @click="toggle">Toggle lazy card</button>
    <p><NuxtLink to="/loading-vue">See the Vue page example</NuxtLink></p>
    <h2>After first paint</h2>
    <LoadCard defer :label="'Deferred card ' + version">
      <template #fallback><p>Loading summary…</p></template>
    </LoadCard>
    <p class="spacer">Scroll down to load the second component ↓</p>
    <h2>On visibility</h2>
    <LoadCard v-if="visible" lazy ref="details" label="Lazy card">
      <template #fallback><p>Waiting for visibility…</p></template>
    </LoadCard>
    <button v-if="visible" @click="$refs.details.increment()">Increment from parent</button>
  </main>
</template>

<style>
.loading .spacer {
  min-height: 110vh;
  color: #536859;
}
.loading button {
  background: #224e3e;
  color: white;
  font: inherit;
  padding: .5rem .75rem;
  margin: .25rem;
  border: 0;
  border-radius: .5rem;
  cursor: pointer;
}
.loading .load-card {
  background: white;
  border: 1px solid #dfe5dc;
  border-radius: .75rem;
  padding: 1rem;
}
.loading h3 {
  margin: 0 0 .5rem;
}
</style>
