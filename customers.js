const byId = id => document.getElementById(id);
const directory = byId('directory');
const recordForm = byId('recordForm');
const recordEditor = byId('recordEditor');
const directoryQuery = byId('directoryQuery');
const historyPet = byId('historyPet');
let customers = [];
let petsByOwner = new Map();
let searchIndex = new Map();
let profileId = null;
let displayedData;

function applySnapshot(data) {
  displayedData = data;
  appointments = data.appointments;
  customers = [...data.customers].sort((a, b) => a.name.localeCompare(b.name, 'el'));
  petsByOwner = new Map(customers.map(c => [c.id, []]));
  for (const pet of data.pets) petsByOwner.get(pet.customerId).push(pet);
  byId('customerCount').textContent = customers.length;
  searchIndex = new Map(customers.map(c => {
    const keys = [c.name, c.phone, ...petsByOwner.get(c.id).map(p => p.name)].map(searchKey);
    return [c.id, keys.map(key => ({key, sound:phonetic(key)}))];
  }));
  if (!directory.hidden) displayDirectory();
}

// Search keys only. Never use a transliteration to determine identity.
const latinLetters = {
  α:'a', β:'v', γ:'g', δ:'d', ε:'e', ζ:'z', η:'i', θ:'th', ι:'i', κ:'k', λ:'l',
  μ:'m', ν:'n', ξ:'ks', ο:'o', π:'p', ρ:'r', σ:'s', ς:'s', τ:'t', υ:'y', φ:'f',
  χ:'ch', ψ:'ps', ω:'o'
};
function plain(value) {
  return value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/ς/g, 'σ');
}

function searchKey(value) {
  return plain(value).replace(/ου/g, 'ou').replace(/[α-ω]/g, c => latinLetters[c] || c)
    .replace(/[^a-z0-9]/g, '');
}

function phonetic(key) {
  return key.replace(/ch|ks/g, 'x').replace(/th/g, '8').replace(/ph/g, 'f')
    .replace(/ou|oy/g, 'u').replace(/ai/g, 'e').replace(/ei|oi|[hy]/g, 'i')
    .replace(/w/g, 'o').replace(/mp|b/g, 'v')
    .replace(/nt/g, 'd').replace(/g(?=i)/g, 'i').replace(/([a-z])\1+/g, '$1');
}

function findCustomers(query) {
  const tokens = query.trim().split(/\s+/).map(searchKey).filter(Boolean);
  if (!tokens.length) return customers;
  const parts = tokens.map(token => ({token, sound:/[a-z]/.test(token) && phonetic(token)}));
  return customers.filter(c => parts.every(({token, sound}) =>
    searchIndex.get(c.id).some(item => item.key.includes(token) || (sound && item.sound.includes(sound)))));
}

function action(parent, label, handler, className = '') {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.textContent = label;
  button.onclick = handler;
  parent.append(button);
  return button;
}

function customerResults(container, query, choose) {
  const results = document.createDocumentFragment();
  for (const c of findCustomers(query)) {
    const item = action(results, '', () => choose(c), 'entry');
    appendText(item, 'strong', c.name);
    const info = [c.phone, petsByOwner.get(c.id).map(p => p.name).join(', ')].filter(Boolean);
    if (info.length) appendText(item, 'span', info.join(' · '));
    if (!info.length && c.notes) appendText(item, 'span', c.notes);
  }
  container.replaceChildren(results);
  container.scrollTop = 0;
}

function showProfile(id) {
  profileId = id;
  historyPet.value = '';
  displayDirectory();
  directory.scrollTop = 0;
}

function displayDirectory() {
  const customer = customers.find(c => c.id === profileId);
  byId('customerList').hidden = !!customer;
  byId('profile').hidden = !customer;
  if (!customer) {
    const list = byId('matches');
    customerResults(list, directoryQuery.value, c => showProfile(c.id));
    if (!list.childElementCount) appendText(list, 'p', customers.length ?
      'Δεν βρέθηκε πελάτης.' : 'Πρόσθεσε τον πρώτο πελάτη ή δημιούργησε καρτέλα με ένα νέο ραντεβού.');
    return;
  }
  byId('profileName').textContent = customer.name;
  byId('profileNotes').textContent = customer.notes;
  const call = byId('profileCall');
  const phone = contactNumber(customer.phone);
  call.textContent = phone ? 'Κλήση · ' + customer.phone : customer.phone;
  if (phone) call.href = 'tel:' + phone;
  else call.removeAttribute('href');
  byId('bookCustomer').onclick = () => openEditor(null, undefined, customer);
  byId('editCustomer').onclick = () => editRecord(false, customer);
  const pets = byId('petList');
  pets.replaceChildren();
  const owned = petsByOwner.get(customer.id);
  for (const pet of owned) {
    const row = document.createElement('div');
    row.className = 'petRow';
    pets.append(row);
    const item = action(row, '', () => editRecord(true, pet), 'entry');
    appendText(item, 'strong', [pet.name, pet.breed].filter(Boolean).join(' · '));
    const notes = petNotes(pet);
    if (notes) appendText(item, 'span', 'Σημειώσεις · ' + notes);
    appendText(item, 'small', 'Επεξεργασία');
    const book = action(row, '+ Ραντεβού', () => openEditor(null, undefined, customer, pet), 'bookPet');
    book.setAttribute('aria-label', 'Νέο ραντεβού για ' + pet.name);
  }
  if (!pets.childElementCount) appendText(pets, 'p', 'Δεν υπάρχουν κατοικίδια.');
  const filter = historyPet.value;
  historyPet.hidden = owned.length < 2;
  historyPet.replaceChildren(new Option('Όλα', ''));
  if (!historyPet.hidden) {
    for (const pet of owned) historyPet.add(new Option(pet.name, pet.id));
    if (owned.some(pet => pet.id === filter)) historyPet.value = filter;
  }
  renderHistory();
}

historyPet.onchange = renderHistory;
function renderHistory() {
  const historyList = byId('historyList');
  historyList.replaceChildren();
  const visits = appointments.filter(a => a.customerId === profileId && (!historyPet.value || a.petId === historyPet.value))
    .sort((a,b) => b.date.localeCompare(a.date) || b.start - a.start);
  for (const visit of visits) {
    const card = action(historyList, '', () => showDetails(visit), 'card ' + visit.status);
    appendText(card, 'strong', visit.date.split('-').reverse().join('/') + ' · ' + interval(visit));
    appendText(card, 'small', statusLabels[visit.status]);
    appendText(card, 'span', visit.pet + ' · ' + visit.service);
    if (visit.price !== null) appendText(card, 'b', euroPrice.format(visit.price / 100));
  }
  if (!visits.length) appendText(historyList, 'p', 'Δεν υπάρχουν συνδεδεμένα ραντεβού.');
}

function switchPage(showCustomers) {
  directory.hidden = !showCustomers;
  document.querySelector('main').hidden = showCustomers;
  byId(showCustomers ? 'home' : 'customersButton').removeAttribute('aria-current');
  byId(showCustomers ? 'customersButton' : 'home').setAttribute('aria-current', 'page');
  if (showCustomers) showProfile(null);
  else agenda.scrollTop = 0;
}
byId('home').onclick = () => switchPage(false);
byId('customersButton').onclick = () => switchPage(true);
byId('backList').onclick = () => showProfile(null);
directoryQuery.oninput = displayDirectory;
byId('newCustomer').onclick = () => editRecord(false);
byId('newPet').onclick = () => editRecord(true);

// Keep a separate set of the same pet controls while the customer dialog is open.
const draftEditor = byId('draftPetEditor');
const draftForm = byId('draftPetForm');
const draftFields = byId('petFields').cloneNode(true);
draftFields.removeAttribute('id');
draftForm.querySelector('.primary').before(draftFields);

// Schema 2 keeps three strings. Only edited notes are consolidated into grooming.
function petNotes(pet) {
  if (!pet.behavior && !pet.needs) return pet.grooming;
  return [
    pet.grooming && 'Περιποίηση: ' + pet.grooming,
    pet.behavior && 'Συμπεριφορά: ' + pet.behavior,
    pet.needs && 'Ιδιαίτερες ανάγκες: ' + pet.needs
  ].filter(Boolean).join('\n');
}

function prepareRecord(modal, form, original, pets = []) {
  form.reset();
  for (const [key,value] of Object.entries(original ?? {})) {
    const field = form.elements.namedItem(key);
    if (field) field.value = key === 'grooming' ? petNotes(original) : value;
  }
  const state = () => JSON.stringify([[...new FormData(form)], pets]);
  protectChanges(modal, state, () => modal.inert, discard =>
    ask('Μη αποθηκευμένες αλλαγές',
      'Οι αλλαγές που πραγματοποίησες δεν έχουν αποθηκευτεί. Θέλεις να τις απορρίψεις;',
      'Απόρριψη αλλαγών', discard, false, 'Συνέχεια επεξεργασίας'));
}

function recordValues(form, original) {
  const row = Object.fromEntries([...new FormData(form)].map(([k,v]) =>
    [k, k === 'name' || k === 'grooming' ? v : v.trim()]));
  if (!('grooming' in row)) return row;
  // Textareas normalize CRLF on input. Keep the original strings on unrelated edits.
  if (original && row.grooming === petNotes(original).replace(/\r\n?/g, '\n')) {
    return {...original, name:row.name, breed:row.breed};
  }
  return {...row, behavior:'', needs:''};
}

function managePets(customerId, pets, originals) {
  const list = byId('draftPets');
  const add = byId('addDraftPet');
  add.onclick = () => edit(pets.length);

  function edit(index) {
    const pet = pets[index];
    byId('draftPetTitle').textContent = pet ? 'Επεξεργασία κατοικιδίου' : 'Νέο κατοικίδιο';
    draftForm.querySelector('.primary').textContent = pet ? 'Εφαρμογή αλλαγών' : 'Προσθήκη';
    prepareRecord(draftEditor, draftForm, pet);
    draftForm.onsubmit = event => {
      event.preventDefault();
      const values = recordValues(draftForm, originals.get(pet?.id));
      if (!values.name.trim()) return draftForm.elements.namedItem('name').focus();
      const row = {...pet, ...values, id:pet?.id ?? crypto.randomUUID(), customerId};
      function apply() {
        pets[index] = row;
        draftEditor.close();
        render();
        list.children[index].querySelector('.entry').focus();
      }
      if (!pet && duplicate(row, true, pets)) confirmNew(apply);
      else apply();
    };
    draftEditor.showModal();
    draftEditor.firstElementChild.scrollTop = 0;
  }

  function render() {
    byId('draftPetCount').textContent = 'Κατοικίδια (' + pets.length + ')';
    list.replaceChildren();
    pets.forEach((pet,index) => {
      const row = document.createElement('div');
      row.className = 'petRow';
      list.append(row);
      const item = action(row, '', () => edit(index), 'entry');
      item.append(document.querySelector('header .logo').cloneNode(true));
      appendText(item, 'strong', pet.name);
      if (pet.breed) appendText(item, 'span', pet.breed);
      appendText(item, 'small', 'Επεξεργασία');
      if (!originals.has(pet.id)) {
        const remove = action(row, 'Αφαίρεση', () =>
          ask('Αφαίρεση κατοικιδίου', 'Να αφαιρεθεί από τη φόρμα το κατοικίδιο «' + pet.name + '»;', 'Αφαίρεση', () => {
            pets.splice(index, 1);
            render();
            add.focus();
          }), 'danger');
        remove.setAttribute('aria-label', 'Αφαίρεση ' + pet.name);
      }
    });
  }
  render();
}

function editRecord(isPet, original) {
  const id = original?.id ?? crypto.randomUUID();
  const pets = isPet ? [] : [...(petsByOwner.get(id) ?? [])];
  const originals = new Map(pets.map(pet => [pet.id, pet]));
  byId('customerPets').hidden = isPet;
  if (!isPet) managePets(id, pets, originals);
  byId('recordError').textContent = '';
  byId('recordTitle').textContent = isPet ? (original ? 'Επεξεργασία κατοικιδίου' : 'Νέο κατοικίδιο')
    : (original ? 'Επεξεργασία πελάτη' : 'Νέος πελάτης');
  byId('nameLabel').textContent = isPet ? 'Όνομα κατοικιδίου' : 'Ονοματεπώνυμο';
  const recordName = recordForm.elements.namedItem('name');
  recordName.maxLength = isPet ? 80 : 100;
  byId('personFields').disabled = byId('personFields').hidden = isPet;
  byId('petFields').disabled = byId('petFields').hidden = !isPet;
  prepareRecord(recordEditor, recordForm, original, pets);
  recordForm.onsubmit = event => {
    event.preventDefault();
    const row = recordValues(recordForm, original);
    if (!row.name.trim()) return recordName.focus();
    row.id = id;
    if (isPet) row.customerId = profileId;
    async function commit() {
      if (recordEditor.inert) return;
      recordEditor.inert = true;
      try {
        const data = await snapshot((rows, stores) => {
          if (isPet && !rows.customers.some(c => c.id === row.customerId)) throw new RecordConflict();
          writeRow(rows, stores, isPet ? 'pets' : 'customers', row, original);
          for (const pet of pets) {
            const previous = originals.get(pet.id);
            if (previous !== pet && JSON.stringify(previous) !== JSON.stringify(pet)) {
              writeRow(rows, stores, 'pets', pet, previous);
            }
          }
        });
        profileId = isPet ? row.customerId : row.id;
        applySnapshot(data);
        recordEditor.close();
        autoBackup();
      } catch (error) {
        byId('recordError').textContent = error instanceof RecordConflict ? conflictMessage :
          'Δεν αποθηκεύτηκε. Έλεγξε τα στοιχεία και δοκίμασε ξανά.';
        byId('recordError').scrollIntoView({block:'nearest'});
      } finally {
        recordEditor.inert = false;
      }
    }
    if (!original && duplicate(row, isPet)) confirmNew(commit);
    else commit();
  };
  recordEditor.showModal();
  recordEditor.firstElementChild.scrollTop = 0;
}

function duplicate(row, isPet, pets = petsByOwner.get(row.customerId)) {
  const sameName = item => searchKey(item.name) === searchKey(row.name);
  if (isPet) return pets?.some(sameName);
  const phone = contactNumber(row.phone);
  return customers.some(c => sameName(c) || (phone && contactNumber(c.phone) === phone));
}
function confirmNew(proceed) {
  ask('Πιθανή διπλή εγγραφή', 'Υπάρχει ήδη καρτέλα με ίδιο όνομα ή τηλέφωνο. Δημιουργία ξεχωριστής καρτέλας;',
    'Νέα καρτέλα', proceed);
}

// Keep the historical appointment fields independent of directory records.
const linkQuery = byId('linkQuery');
const suggestions = byId('suggestions');
let link;
fields.customer.addEventListener('input', () => {
  if (!current && !link.customerId) lookup(fields.customer);
});
function bookingState() {
  return JSON.stringify([values(), link]);
}

function initLink(a, customer, pet) {
  linkQuery.value = '';
  fields.customer.placeholder = a ? '' : 'Όνομα, τηλέφωνο ή κατοικίδιο';
  link = a ? (a.customerId ? {customerId:a.customerId, petId:a.petId} : null) : {};
  if (customer) selectCustomer(customer, pet);
  else renderLink();
}

function selectCustomer(customer, pet) {
  const pets = petsByOwner.get(customer.id);
  const selectedPet = pet ?? (pets.length === 1 && !current ? pets[0] : null);
  link = {customerId:customer.id, petId:selectedPet?.id ?? null};
  if (!current) {
    fields.customer.value = customer.name;
    fields.phone.value = customer.phone;
    fields.pet.value = selectedPet?.name ?? '';
  }
  renderLink();
}

function renderLink() {
  suggestions.replaceChildren();
  for (const field of [fields.customer, fields.pet]) {
    if (field.hasAttribute('aria-invalid')) {
      field.removeAttribute('aria-invalid');
      errorText.textContent = '';
    }
  }
  const chosen = byId('chosen');
  const choices = byId('petChoices');
  chosen.replaceChildren();
  choices.replaceChildren();
  const owner = customers.find(c => c.id === link?.customerId);
  const pets = owner ? petsByOwner.get(owner.id) : [];
  byId('linkPanel').hidden = !current || !!link;
  byId('createLink').hidden = !!current?.customerId;
  fields.customer.readOnly = fields.phone.readOnly = !!owner && !current;
  fields.pet.readOnly = !!link?.petId && !current;
  fields.pet.closest('label').hidden = !!link?.petId;
  if (owner || (current && link)) {
    appendText(chosen, 'strong', owner ? owner.name : 'Νέα καρτέλα');
    action(chosen, current?.customerId ? 'Αλλαγή' : (current ? 'Ακύρωση σύνδεσης' : 'Αλλαγή πελάτη'), () => {
      link = current ? null : {};
      if (!current) fields.customer.value = fields.phone.value = fields.pet.value = '';
      linkQuery.value = '';
      renderLink();
      (current ? linkQuery : fields.customer).focus();
    });
    if (current) appendText(chosen, 'p', 'Η σύνδεση δεν αλλάζει τα στοιχεία της επίσκεψης.');
  }
  if (owner) {
    for (const pet of pets) {
      const button = action(choices, [pet.name, pet.breed].filter(Boolean).join(' · '), () => {
        link.petId = pet.id;
        if (!current) fields.pet.value = pet.name;
        renderLink();
      });
      button.setAttribute('aria-pressed', String(link.petId === pet.id));
    }
    const add = action(choices, current ? '+ Νέο από την επίσκεψη' : '+ Νέο κατοικίδιο', () => {
      link.petId = null;
      link.newPet = true;
      if (!current) fields.pet.value = '';
      renderLink();
      fields.pet.focus();
    });
    add.setAttribute('aria-pressed', String(!link.petId && (!!link.newPet || (!current && !pets.length))));
    if (current && !link.petId && !link.newPet) appendText(choices, 'p', 'Επίλεξε κατοικίδιο για τη σύνδεση.');
  }
  saveSms.disabled = Boolean(current) || !contactNumber(fields.phone.value);
}

function lookup(input) {
  input.closest('label').after(suggestions);
  suggestions.replaceChildren();
  if (input.value.trim()) customerResults(suggestions, input.value, selectCustomer);
  if (suggestions.childElementCount) suggestions.scrollIntoView({block:'nearest'});
}
linkQuery.oninput = () => lookup(linkQuery);
byId('createLink').onclick = () => {
  link = {};
  renderLink();
};

function submitLinked(a, openSms) {
  // Simply opening the search on a linked appointment must not detach its history.
  if (!link && current?.customerId) {
    a.customerId = current.customerId;
    a.petId = current.petId;
  }
  if (!link) return save(a, openSms);
  const ownerId = link.customerId;
  if (current && ownerId && !link.petId && !link.newPet)
    return invalid(fields.pet, 'Επίλεξε κατοικίδιο ή πρόσθεσε νέο.');
  const customer = ownerId ? null : {id:crypto.randomUUID(), name:a.customer, phone:a.phone, notes:''};
  const customerId = ownerId || customer.id;
  const pet = link.petId ? null : {id:crypto.randomUUID(), customerId, name:a.pet,
    breed:'', grooming:'', behavior:'', needs:''};
  a.customerId = customerId;
  a.petId = link.petId || pet.id;
  const commit = () => save(a, openSms, {customer, pet});
  if (customer ? duplicate(customer, false) : pet && duplicate(pet, true)) confirmNew(commit);
  else commit();
}

function saveLink(data, stores, candidate, {customer, pet}) {
  if (customer) writeRow(data, stores, 'customers', customer);
  if (pet) writeRow(data, stores, 'pets', pet);
  if (!data.customers.some(c => c.id === candidate.customerId) ||
      !data.pets.some(p => p.id === candidate.petId && p.customerId === candidate.customerId)) {
    throw new RecordConflict();
  }
}
