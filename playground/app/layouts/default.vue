<template>
  <div class="playground-shell">
    <header class="site-header">
      <div class="site-bar">
        <NuxtLink class="site-name" to="/">nuxt-livewire</NuxtLink>
        <nav class="site-nav" aria-label="Examples">
          <NuxtLink to="/">Playground</NuxtLink>
          <NuxtLink to="/gallery">Gallery</NuxtLink>
          <NuxtLink to="/data">Forms &amp; data</NuxtLink>
          <NuxtLink to="/activity">Activity</NuxtLink>
          <NuxtLink to="/actions">Actions</NuxtLink>
          <NuxtLink to="/loading">Loading</NuxtLink>
          <NuxtLink to="/session">Session</NuxtLink>
          <NuxtLink to="/model">Model</NuxtLink>
          <NuxtLink to="/stream">Streaming</NuxtLink>
          <NuxtLink to="/islands">Islands</NuxtLink>
        </nav>
      </div>
    </header>
    <div class="site-content">
      <slot />
    </div>
  </div>
</template>

<style>
html {
  color-scheme: light;
}

body {
  margin: 0;
  color: #17241f;
  background: #f6f7f3;
  font: 1rem/1.5 system-ui, sans-serif;
}

.playground-shell :focus-visible {
  outline: 2px solid #34725b;
  outline-offset: 4px;
}
</style>

<style scoped>
.site-header {
  position: sticky;
  z-index: 1;
  top: 0;
  border-bottom: 1px solid #dfe5dc;
  background: #fcfdf9;
}

.site-bar,
.site-content {
  width: min(100% - 3rem, 74rem);
  margin-inline: auto;
}

.site-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  min-height: 4rem;
  gap: .5rem 1.5rem;
  padding-block: .375rem;
  box-sizing: border-box;
}

.site-name {
  color: inherit;
  font-weight: 750;
  letter-spacing: -.035em;
  text-decoration: none;
}

.site-nav {
  display: flex;
  align-items: center;
  gap: .25rem;
}

.site-nav a {
  display: block;
  border-radius: .5rem;
  padding: .5rem .75rem;
  color: #3b594d;
  font-size: .9rem;
  font-weight: 600;
  text-decoration: none;
}

.site-nav a:hover {
  background: #edf2eb;
}

.site-nav .router-link-exact-active {
  color: #224e3e;
  background: #e5eee6;
}

.site-content {
  padding-block: 2.5rem 3rem;
}

@media (max-width: 520px) {
  .site-bar,
  .site-content {
    width: calc(100% - 2rem);
  }

  .site-content {
    padding-block-start: 1.5rem;
  }
}
</style>
