<script setup lang="ts">
import { count, like } from 'drizzle-orm'
import { db } from '../../server/database'
import { users } from '../../server/database/schema'

const page = urlState('page', 1)
const search = urlState('q', '')
const filter = computed(() => search.value ? like(users.name, `%${search.value}%`) : undefined)
const total = computed(() => db.select({ value: count() }).from(users).where(filter.value).get()?.value ?? 0)
const pagination = computed(() => paginate(total.value, page.value, 3))
const rows = computed(() => db.select({ id: users.id, name: users.name, email: users.email })
  .from(users).where(filter.value).orderBy(users.id)
  .limit(pagination.value.limit).offset(pagination.value.offset).all())

function filterUsers() {
  page.value = 1
}

function previousPage() {
  page.value = Math.max(1, pagination.value.page - 1)
}

function nextPage() {
  page.value = Math.min(pagination.value.page + 1, pagination.value.pageCount)
}
</script>

<template>
  <main class="data-page">
    <h1>Server forms and pagination</h1>
    <section class="data-panel" aria-labelledby="users-heading">
      <h2 id="users-heading">Users</h2>
      <form class="controls" @submit.prevent="filterUsers">
        <label>
          Name
          <input v-model.trim="search" type="search" name="q">
        </label>
        <button type="submit">Search</button>
      </form>

      <ul v-if="rows.length">
        <li v-for="user in rows" :key="user.id">{{ user.name }} · {{ user.email }}</li>
      </ul>
      <p v-else>No users found.</p>

      <nav class="controls" aria-label="User pages">
        <button type="button" :disabled="!pagination.hasPrevious" @click="previousPage">Previous</button>
        <span>Page {{ pagination.page }} of {{ pagination.pageCount }}</span>
        <button type="button" :disabled="!pagination.hasNext" @click="nextPage">Next</button>
      </nav>
    </section>
    <FileUploadExample />
  </main>
</template>

<style>
.data-page {
  display: grid;
  gap: 1.25rem;
  max-width: 46rem;
}

.data-page h1,
.data-page h2 {
  margin: 0;
  line-height: 1.2;
}

.data-panel {
  padding: clamp(1rem, 3vw, 1.75rem);
  border: 1px solid #dfe5dc;
  border-radius: .75rem;
  background: #fcfdf9;
  overflow-wrap: anywhere;
}

.data-panel .controls {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: .75rem;
  margin-block: 1rem;
}

.data-panel label {
  display: grid;
  gap: .375rem;
  min-width: 0;
}

.data-panel input,
.data-panel button {
  box-sizing: border-box;
  max-width: 100%;
  padding: .5rem .75rem;
  border: 1px solid #abbeb2;
  border-radius: .35rem;
  font: inherit;
}

.data-panel button {
  background: #e5eee6;
  color: #224e3e;
  cursor: pointer;
}

.data-panel button:disabled {
  opacity: .5;
  cursor: default;
}
</style>
