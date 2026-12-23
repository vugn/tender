// Thrown whenever Tender does not complete a purchase. `code` is for programs, `message` is for people.
// `converted` and `charged` say where the money is: `charged` is true, false, or undefined when it could not be read.
export class Declined extends Error {
  name = "Declined";

  constructor(code, message, { converted = null, charged = false, cause } = {}) {
    super(message, { cause });
    Object.assign(this, { code, converted, charged });
  }
}
