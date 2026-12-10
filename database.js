const placementDatabase = (() => {
  const databaseName = 'placementPilot';
  const version = 11;
  const stores = ['users', 'profiles', 'companies', 'jobs', 'candidates', 'evaluations', 'requests'];

  function open() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(databaseName, version);
      request.onupgradeneeded = (event) => {
        const database = request.result;
        const upgradeTransaction = request.transaction;
        stores.forEach((storeName) => {
          const isNewStore = !database.objectStoreNames.contains(storeName);
          if (isNewStore) {
            database.createObjectStore(storeName, { keyPath: 'id', autoIncrement: true });
          }
          const seedRecords = placementSeedData?.[storeName] || [];
          const store = request.transaction.objectStore(storeName);
          if (isNewStore) seedRecords.forEach((record) => store.put(record));
        });
        if (event.oldVersion < 7) {
          const sampleEmails = new Set(['aisha@example.com', 'rohan@example.com', 'priya@example.com', 'rahul@example.com', 'neha@example.com']);
          const users = upgradeTransaction.objectStore('users');
          users.openCursor().onsuccess = (event) => {
            const cursor = event.target.result;
            if (!cursor) return;
            if (sampleEmails.has(cursor.value.email)) cursor.delete();
            cursor.continue();
          };
        }
        if (event.oldVersion < 8) {
          ['users', 'profiles', 'candidates', 'evaluations', 'requests'].forEach((storeName) => {
            upgradeTransaction.objectStore(storeName).clear();
          });
          sessionStorage.removeItem('placementCurrentUser');
        }
        if (event.oldVersion < 10) {
          upgradeTransaction.objectStore('users').clear();
          sessionStorage.removeItem('placementCurrentUser');
        }
        if (event.oldVersion < 11) {
          const jobs = upgradeTransaction.objectStore('jobs');
          const countRequest = jobs.count();
          countRequest.onsuccess = () => {
            if (countRequest.result === 0) {
              (placementSeedData?.jobs || []).forEach((job) => jobs.put(job));
            }
          };
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function transaction(storeName, mode, action) {
    const database = await open();
    return new Promise((resolve, reject) => {
      const request = action(database.transaction(storeName, mode).objectStore(storeName));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  return {
    getAll: (storeName) => transaction(storeName, 'readonly', (store) => store.getAll()),
    get: (storeName, key) => transaction(storeName, 'readonly', (store) => store.get(key)),
    add: (storeName, value) => transaction(storeName, 'readwrite', (store) => store.add(value)),
    put: (storeName, value) => transaction(storeName, 'readwrite', (store) => store.put(value)),
    delete: (storeName, key) => transaction(storeName, 'readwrite', (store) => store.delete(key)),
    clear: async () => {
      const database = await open();
      await Promise.all(stores.map((storeName) => new Promise((resolve, reject) => {
        const request = database.transaction(storeName, 'readwrite').objectStore(storeName).clear();
        request.onsuccess = resolve;
        request.onerror = () => reject(request.error);
      })));
    },
  };
})();

['placementUsers', 'placementCurrentUser', 'placementEvaluations'].forEach((key) => localStorage.removeItem(key));