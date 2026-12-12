<script setup lang="ts">
const visits = state(100)
const descending = state(false)
const query = state('')
const names = ['Ada', 'Grace', 'Linus', 'Margaret']
let readTable = false

function users() {
  readTable = true
  const rows = names.filter(name => name.toLowerCase().includes(query.value.toLowerCase()))
  return descending.value ? rows.reverse() : rows
}

function refreshStats() {
  visits.value++
}

function sortUsers() {
  descending.value = !descending.value
}
</script>

<template>
  <main class="islands-example">
    <h1>Dashboard</h1>
    <p>Visits at last full render: {{ visits }}</p>
    <button @click="refreshStats">Refresh dashboard</button>
    <div class="dashboard-grid">
      <template v-island="users">
        <section>
          <h2>Users</h2>
          <label>Filter <input v-model.live="query"></label>
          <DashboardUsers :users="users()" />
          <button @click="sortUsers">Reverse order</button>
        </section>
      </template>
      <template v-island="'statistics'">
        <section>
          <h2>Statistics</h2>
          <p>Visits: {{ visits }}</p>
          <p>Table evaluated in this render: {{ readTable ? 'yes' : 'no' }}</p>
          <button @click="refreshStats">Refresh statistics</button>
        </section>
      </template>
    </div>
  </main>
</template>

<style>
.dashboard-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 20rem), 1fr));
  gap: 1rem;
  margin-top: 1rem;
}
.dashboard-grid section {
  border-radius: .75rem;
  padding: 1.25rem;
  background: white;
  border: 1px solid #dfe5dc;
}
.dashboard-grid h2 { margin-top: 0; }
.dashboard-grid table { width: 100%; margin: 1rem 0; text-align: left; }
.dashboard-grid td { border-top: 1px solid #dfe5dc; }
.dashboard-grid button { margin-top: .5rem; }
.islands-example button, .islands-example input {
  font: inherit;
  padding: .5rem .75rem;
  border: 1px solid #aebfb4;
  border-radius: .5rem;
}
.islands-example button { background: #224e3e; color: white; cursor: pointer; }
</style>
