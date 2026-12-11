<script setup lang="ts">
import { eq } from "drizzle-orm";
import { db } from "../../server/database";
import { users } from "../../server/database/schema";

const userFields = { id: users.id, name: users.name, email: users.email };
const selectUsers = db.select(userFields).from(users).orderBy(users.id);
const userList = computed(() => selectUsers.all());
const notice = state("");
const editingUserId = state<number | null>(null);
const editForm = state({ name: "", email: "" });
const editError = state("");
const SQLITE_CONSTRAINT_UNIQUE = 2067;

function addUser() {
  const id = crypto.randomUUID();
  const name = `User ${id.slice(0, 8)}`;

  db.insert(users)
    .values({ name, email: `user-${id}@example.test` })
    .run();

  js((name) => {
    $state.notice = `${name} added`;
  }, name);
}

function editUser(id: number) {
  if (!Number.isSafeInteger(id)) return;

  const user = db.select(userFields).from(users).where(eq(users.id, id)).get();
  if (!user) return;

  editingUserId.value = user.id;
  editForm.value = { name: user.name, email: user.email };
  editError.value = "";
}

function cancelEdit() {
  editingUserId.value = null;
  editError.value = "";
}

function saveUser() {
  const id = editingUserId.value;
  if (id === null) return;

  const form = editForm.value;
  const name = typeof form?.name === "string" ? form.name.trim() : "";
  const email = typeof form?.email === "string" ? form.email.trim() : "";
  if (!name || !/^[^\s@]+@[^\s@]+$/.test(email)) {
    editError.value = "Enter a name and a valid email address.";
    return;
  }

  let updated: { name: string } | undefined;
  try {
    updated = db.update(users)
      .set({ name, email })
      .where(eq(users.id, id))
      .returning({ name: users.name })
      .get();
  } catch (error) {
    const cause = error instanceof Error ? error.cause ?? error : error;
    if (!cause || typeof cause !== "object" || !("errcode" in cause) || cause.errcode !== SQLITE_CONSTRAINT_UNIQUE) throw error;

    editError.value = "This email is already in use.";
    return;
  }

  cancelEdit();
  js((message) => {
    $state.notice = message;
  }, updated ? `${updated.name} updated` : "User already removed");
}

function removeUser(id: number) {
  if (!Number.isSafeInteger(id)) return;

  const removed = db.delete(users)
    .where(eq(users.id, id))
    .returning({ name: users.name })
    .get();

  js((message) => {
    $state.notice = message;
  }, removed ? `${removed.name} removed` : "User already removed");
}
</script>

<template>
  <div>
    <ModuleDemo />
    <section aria-labelledby="users-heading">
      <h2 id="users-heading">Users</h2>
      <ul v-if="userList.length">
        <li v-for="user in userList" :key="user.id">
          <form v-if="editingUserId === user.id" :aria-label="`Edit ${user.name}`" @submit.prevent="saveUser">
            <label>
              Name
              <input v-model.trim="editForm.name" name="name" required>
            </label>
            <label>
              Email
              <input v-model.trim="editForm.email" name="email" type="email" required>
            </label>
            <button type="submit">Save</button>
            <button type="button" @click="cancelEdit">Cancel</button>
            <p v-if="editError" role="alert">{{ editError }}</p>
          </form>
          <template v-else>
            {{ user.name }} · {{ user.email }}
            <button type="button" :aria-label="`Edit ${user.name}`" @click="editUser(user.id)">Edit</button>
            <button type="button" :aria-label="`Remove ${user.name}`" @click="removeUser(user.id)">Remove</button>
          </template>
        </li>
      </ul>
      <p v-else>No users yet.</p>
    </section>
    <section>
      <button type="button" @click="addUser">Add random user</button>
      <output aria-live="polite">{{ $state.notice }}</output>
    </section>
  </div>
</template>
