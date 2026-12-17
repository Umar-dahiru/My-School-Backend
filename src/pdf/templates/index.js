// Template registry: add a new template by creating a file in this folder and adding one import entry here.
// Template keys are fixed server-side; never derive module paths from request parameters.
import classic from './classic.js';
import compact from './compact.js';

export default Object.freeze({ classic, compact });
