import { chatStorage } from "./replit_integrations/chat/storage";

export interface IStorage {
  // Add any additional storage methods here
}

export const storage = {
  ...chatStorage,
  // Add any additional storage implementations here
};
