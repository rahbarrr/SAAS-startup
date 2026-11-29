import { Directory, File, Paths } from "expo-file-system";

function evidenceDirectory() {
  return new Directory(Paths.document, "fieldtrack-pending-evidence");
}

export function copyPendingEvidence(uri: string, id: string) {
  const directory = evidenceDirectory();
  directory.create({ idempotent: true, intermediates: true });
  const file = new File(directory, id);
  new File(uri).copy(file);
  return file;
}

export function getPendingEvidence(id: string) {
  return new File(evidenceDirectory(), id);
}

export function removePendingEvidence(id: string) {
  const file = getPendingEvidence(id);
  if (file.exists) file.delete();
}

export function clearPendingEvidence() {
  const directory = evidenceDirectory();
  if (directory.exists) directory.delete();
}
