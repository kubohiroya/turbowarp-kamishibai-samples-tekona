import {createWorkshopStore} from '@kubohiroya/turbowarp-kamishibai-ws/store.js';
import {WORKSHOP_ID} from './config.js';

export const {store, storageAvailable} = createWorkshopStore(WORKSHOP_ID);
