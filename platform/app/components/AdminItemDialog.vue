<script setup lang="ts">
// Admin, Shop: adding or editing an item (and uploading its picture). It's
// open while it's on the page: emits saved, then close when it closes.
const props = defineProps<{ item: any; colors: string[]; pricing: any }>();
const emit = defineEmits<{ saved: []; close: [] }>();

const open = ref(true);
const item = props.item;
const form = reactive<Record<string, any>>({
  name: item?.name || '',
  description: item?.description || '',
  price: item?.price ?? '',
  stock: item?.stock ?? '',
  maxPerUser: item?.maxPerUser ?? '',
  sku: item?.sku || '',
  regions: item?.regions || '',
  imageUrl: item?.image && !item.image.startsWith(location.origin) ? item.image : '',
  color: item?.color || 'pink',
  pinned: item ? item.pinned : false,
  active: item ? item.active : true,
  digital: item ? item.digital : false,
  needsShip: item ? item.needsShip : false,
  firstFree: item ? item.firstFree : false,
});
const errors = reactive<Record<string, string>>({
  name: '', description: '', price: '', stock: '', maxPerUser: '', sku: '', regions: '', imageUrl: '', form: '',
});
const picture = ref<HTMLInputElement | null>(null);
const formError = ref<HTMLElement | null>(null);
const saving = ref(false);

/** Shows an API error next to its field, or in the form's error line, and wiggles it. */
async function showError(err: any) {
  for (const k in errors) errors[k] = '';
  const field = err?.data?.field;
  errors[field && field in errors && field !== 'form' ? field : 'form'] = err?.message || String(err);
  await nextTick();
  const formEl = formError.value?.closest('form');
  const input = field ? (formEl?.elements.namedItem(field) as HTMLElement | null) : null;
  replay(input || formError.value || formEl, 'c-nope');
  input?.focus();
}

async function save() {
  if (saving.value) return;
  saving.value = true;
  try {
    const payload = {
      name: form.name, description: form.description, price: Number(form.price),
      stock: form.stock === '' ? null : Number(form.stock), maxPerUser: form.maxPerUser === '' ? null : Number(form.maxPerUser),
      regions: form.regions, imageUrl: form.imageUrl || null, color: form.color, pinned: form.pinned, active: form.active, digital: form.digital, needsShip: form.needsShip, firstFree: form.firstFree,
      sku: form.sku,
    };
    const r = item ? await send(`/api/admin/shop/items/${item.id}`, payload, 'PATCH') : await send('/api/admin/shop/items', payload);
    const file = picture.value?.files?.[0];
    if (file) await api(`/api/admin/shop/items/${r.item.id}/image`, { method: 'PUT', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file });
    open.value = false;
    emit('saved');
  } catch (err) {
    showError(err);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <AppDialog v-model:open="open" :title="item ? `Edit ${item.name}` : 'New item'" @submit="save" @close="emit('close')">
    <div class="field"><label>Name</label><input v-model="form.name" class="c-input wide" name="name" aria-label="Name" maxlength="80"><span class="error" data-error-for="name">{{ errors.name }}</span></div>
    <div class="field"><label>Description</label><textarea v-model="form.description" class="c-input wide area" name="description" aria-label="Description" maxlength="1000" /><span class="error" data-error-for="description">{{ errors.description }}</span></div>
    <p v-if="pricing" class="fine">Programs spend about ${{ pricing.dollarsPerHour }} on prizes for each approved hour, and an hour here is worth {{ pricing.coinsPerHour }} coins. So price an item at about {{ pricing.coinsPerDollar }} coins for each dollar that it costs, with shipping.</p>
    <div class="row">
      <div class="field"><label>Price in coins</label><input v-model="form.price" class="c-input wide" name="price" aria-label="Price in coins" type="number" min="0"><span class="error" data-error-for="price">{{ errors.price }}</span></div>
      <div class="field"><label>Stock (leave empty for unlimited)</label><input v-model="form.stock" class="c-input wide" name="stock" aria-label="Stock (leave empty for unlimited)" type="number" min="0"><span class="error" data-error-for="stock">{{ errors.stock }}</span></div>
      <div class="field"><label>Limit per person (leave empty for no limit)</label><input v-model="form.maxPerUser" class="c-input wide" name="maxPerUser" aria-label="Limit per person (leave empty for no limit)" type="number" min="0"><span class="error" data-error-for="maxPerUser">{{ errors.maxPerUser }}</span></div>
    </div>
    <div class="field"><label>SKU (for the warehouse)</label><input v-model="form.sku" class="c-input wide" name="sku" aria-label="SKU (for the warehouse)" maxlength="64"><span class="error" data-error-for="sku">{{ errors.sku }}</span></div>
    <div class="field"><label>Where it can be shipped (a note)</label><input v-model="form.regions" class="c-input wide" name="regions" aria-label="Where it can be shipped (a note)" maxlength="200"><span class="error" data-error-for="regions">{{ errors.regions }}</span></div>
    <div class="field"><label>Picture link (https), or upload one below</label><input v-model="form.imageUrl" class="c-input wide" name="imageUrl" aria-label="Picture link (https), or upload one below" type="url"><span class="error" data-error-for="imageUrl">{{ errors.imageUrl }}</span></div>
    <div class="field"><label>Upload a picture</label><input ref="picture" type="file" name="picture" aria-label="Upload a picture" accept="image/png,image/jpeg,image/gif,image/webp"></div>
    <div class="row">
      <div class="field"><label>Color</label><select v-model="form.color" class="c-input" name="color" aria-label="Color"><option v-for="c in colors" :key="c" :value="c">{{ c }}</option></select></div>
      <label class="check"><input v-model="form.active" type="checkbox" name="active">On sale</label>
      <label class="check"><input v-model="form.pinned" type="checkbox" name="pinned">Pinned to the top</label>
      <label class="check"><input v-model="form.digital" type="checkbox" name="digital">Digital (sent by email, no address)</label>
      <label class="check"><input v-model="form.needsShip" type="checkbox" name="needsShip">Needs an approved ship first</label>
      <label class="check"><input v-model="form.firstFree" type="checkbox" name="firstFree">The first one is free after an approved ship</label>
    </div>
    <p ref="formError" class="error" data-error-for="form">{{ errors.form }}</p>
    <template #foot>
      <button type="button" class="c-btn ghost" @click="open = false">Cancel</button>
      <button type="submit" :class="['c-btn', 'primary', { busy: saving }]" :disabled="saving"><span v-if="saving" class="spinner" aria-hidden="true" />{{ item ? 'Save' : 'Add it' }}</button>
    </template>
  </AppDialog>
</template>
