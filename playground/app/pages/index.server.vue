<script setup lang="ts">
import { eq } from "drizzle-orm";
import { z } from "zod";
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
const userEditSchema = z.object({
  name: z.string().trim().min(1, "Enter a name."),
  email: z.string().trim().pipe(z.email("Enter a valid email address.")),
});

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

async function saveUser() {
  const id = editingUserId.value;
  if (id === null) return;

  editError.value = "";
  const { name, email } = await $validate(userEditSchema, editForm.value);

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
          <form v-if="editingUserId === user.id" :aria-label="`Edit ${user.name}`" :aria-busy="$request.pending" novalidate @submit.prevent="saveUser">
            <label>
              Name
              <input v-model.trim="editForm.name" name="name" required :aria-invalid="!!$errors.name?.[0]" :aria-describedby="$errors.name?.[0] ? 'edit-name-error' : undefined">
            </label>
            <p v-if="$errors.name?.[0]" id="edit-name-error" role="alert">{{ $errors.name[0] }}</p>
            <label>
              Email
              <input v-model.trim="editForm.email" name="email" type="email" required :aria-invalid="!!($errors.email?.[0] || editError)" :aria-describedby="$errors.email?.[0] || editError ? 'edit-email-error' : undefined">
            </label>
            <p v-if="$errors.email?.[0] || editError" id="edit-email-error" role="alert">{{ $errors.email?.[0] || editError }}</p>
            <p v-if="$errors['']?.[0]" role="alert">{{ $errors[''][0] }}</p>
            <button type="submit" :disabled="$request.pending">
              {{ $request.action === 'saveUser' ? 'Saving…' : 'Save' }}
            </button>
            <button type="button" :disabled="$request.pending" @click="cancelEdit">Cancel</button>
            <p v-if="$request.dirty && !$request.pending">Unsent changes</p>
          </form>
          <template v-else>
            {{ user.name }} · {{ user.email }}
            <button type="button" :aria-label="`Edit ${user.name}`" @click="editUser(user.id)">Edit</button>
            <button type="button" :aria-label="`Remove ${user.name}`" @click="removeUser(user.id)">Remove</button>
          </template>
        </li>
      </ul>
      <p v-else>No users yet.</p>
      <p v-if="$request.error" role="alert">{{ $request.error }}</p>
    </section>
    <section>
      <button type="button" @click="addUser">Add random user</button>
      <output aria-live="polite">{{ $state.notice }}</output>
    </section>
  </div>
</template>
