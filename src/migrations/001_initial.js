// Dates are stored as text: days as YYYY-MM-DD and months as YYYY-MM. Money is whole rupees.
const ref = (t, name, table, onDelete = 'CASCADE') => t.integer(name).unsigned().references('id').inTable(table).onDelete(onDelete);

export async function up(knex) {
  await knex.schema.createTable('users', (t) => {
    t.increments('id');
    t.string('role', 10).notNullable(); // super, admin, user
    t.string('name', 80).notNullable();
    t.string('phone', 10).notNullable().unique();
    t.string('email', 160).unique();
    t.string('password_hash', 100);
    t.boolean('active').notNullable().defaultTo(true);
    t.integer('token_version').notNullable().defaultTo(0);
    t.string('created_on', 10).notNullable();
  });
  await knex.schema.createTable('properties', (t) => {
    t.increments('id');
    t.string('type', 5).notNullable(); // pg, hotel, apt
    t.string('name', 80).notNullable();
    t.string('city', 60).notNullable().defaultTo('');
    ref(t, 'admin_id', 'users', 'RESTRICT').notNullable().unique();
    t.boolean('active').notNullable().defaultTo(true);
    t.string('joined_on', 10).notNullable();
  });
  // The app fee can change from a month onwards; earlier months keep the old fee.
  await knex.schema.createTable('property_fees', (t) => {
    t.increments('id');
    ref(t, 'property_id', 'properties').notNullable();
    t.string('from_month', 7).notNullable();
    t.integer('amount').notNullable();
    t.unique(['property_id', 'from_month']);
  });
  await knex.schema.createTable('property_pauses', (t) => {
    t.increments('id');
    ref(t, 'property_id', 'properties').notNullable();
    t.string('from_month', 7).notNullable();
    t.string('to_month', 7);
  });
  await knex.schema.createTable('app_payments', (t) => {
    t.increments('id');
    ref(t, 'property_id', 'properties').notNullable();
    t.string('month', 7).notNullable();
    t.integer('amount').notNullable();
    t.string('mode', 20).notNullable();
    t.string('paid_on', 10).notNullable();
    t.index(['property_id', 'month']);
  });
  await knex.schema.createTable('floors', (t) => {
    t.increments('id');
    ref(t, 'property_id', 'properties').notNullable();
    t.string('name', 40).notNullable();
    t.integer('sort').notNullable();
  });
  await knex.schema.createTable('room_types', (t) => {
    t.increments('id');
    ref(t, 'property_id', 'properties').notNullable();
    t.string('name', 40).notNullable();
    t.integer('capacity').notNullable();
    t.integer('price').notNullable();
  });
  await knex.schema.createTable('rooms', (t) => {
    t.increments('id');
    ref(t, 'property_id', 'properties').notNullable();
    ref(t, 'floor_id', 'floors', 'RESTRICT').notNullable();
    ref(t, 'room_type_id', 'room_types', 'RESTRICT').notNullable();
    t.string('number', 20).notNullable();
    t.integer('price').notNullable();
    t.boolean('removed').notNullable().defaultTo(false); // kept for past payment records
    t.string('live_number', 20); // the number while the room exists, empty once removed, so it can be used again
    t.unique(['property_id', 'live_number']);
    t.index(['property_id']);
  });
  // What can be filled: each bed in a PG, the whole room in a hotel, the whole flat in an apartment.
  await knex.schema.createTable('units', (t) => {
    t.increments('id');
    ref(t, 'room_id', 'rooms').notNullable();
    t.string('label', 2).notNullable().defaultTo('');
    t.index(['room_id']);
  });
  await knex.schema.createTable('stays', (t) => {
    t.increments('id');
    ref(t, 'property_id', 'properties').notNullable();
    ref(t, 'unit_id', 'units', 'RESTRICT').notNullable();
    ref(t, 'user_id', 'users', 'RESTRICT').notNullable();
    // Filled while the person stays here, empty after they leave. Unique, so two people can never get the same bed.
    t.integer('open_unit_id').unsigned().unique();
    t.string('from_date', 10).notNullable();
    t.string('checkout_date', 10); // hotels only
    t.string('ended_on', 10);
    t.integer('price').notNullable();
    t.integer('deposit').notNullable().defaultTo(0);
    t.boolean('remind').notNullable().defaultTo(true);
    t.index(['property_id', 'ended_on']);
    t.index(['user_id']);
  });
  await knex.schema.createTable('charges', (t) => {
    t.increments('id');
    ref(t, 'stay_id', 'stays').notNullable();
    t.string('period', 7).notNullable(); // a month, or "stay" for a hotel bill
    t.integer('amount').notNullable();
    t.string('due_date', 10).notNullable();
    t.unique(['stay_id', 'period']);
  });
  await knex.schema.createTable('payments', (t) => {
    t.increments('id');
    ref(t, 'stay_id', 'stays').notNullable();
    ref(t, 'property_id', 'properties').notNullable();
    t.integer('amount').notNullable();
    t.string('mode', 20).notNullable();
    t.string('paid_on', 10).notNullable();
    t.index(['property_id', 'paid_on']);
    t.index(['stay_id']);
  });
  await knex.schema.createTable('expenses', (t) => {
    t.increments('id');
    ref(t, 'property_id', 'properties').notNullable();
    t.string('spent_on', 10).notNullable();
    t.string('category', 40).notNullable();
    t.integer('amount').notNullable();
    t.string('note', 200).notNullable().defaultTo('');
    t.string('mode', 20).notNullable();
    t.index(['property_id', 'spent_on']);
  });
  await knex.schema.createTable('staff', (t) => {
    t.increments('id');
    ref(t, 'property_id', 'properties').notNullable();
    t.string('name', 80).notNullable();
    t.string('role', 60).notNullable();
    t.boolean('active').notNullable().defaultTo(true);
  });
  await knex.schema.createTable('complaints', (t) => {
    t.increments('id');
    ref(t, 'property_id', 'properties').notNullable();
    ref(t, 'user_id', 'users', 'SET NULL');
    t.integer('number').notNullable();
    t.string('raised_by', 80).notNullable();
    t.string('kind', 10).notNullable(); // Repair, Complaint, Request
    t.string('category', 40).notNullable();
    t.string('place', 40).notNullable();
    t.string('description', 1000).notNullable();
    t.string('photo', 80);
    t.boolean('urgent').notNullable().defaultTo(false);
    t.string('status', 12).notNullable().defaultTo('New');
    ref(t, 'staff_id', 'staff', 'SET NULL');
    t.string('created_at', 24).notNullable();
    t.unique(['property_id', 'number']);
  });
  await knex.schema.createTable('complaint_events', (t) => {
    t.increments('id');
    ref(t, 'complaint_id', 'complaints').notNullable();
    t.string('text', 160).notNullable();
    t.string('created_at', 24).notNullable();
    t.index(['complaint_id']);
  });
  await knex.schema.createTable('reminder_settings', (t) => {
    t.integer('property_id').unsigned().primary().references('id').inTable('properties').onDelete('CASCADE');
    t.boolean('enabled').notNullable().defaultTo(true);
    t.integer('due_day').notNullable().defaultTo(5);
    t.string('offsets', 30).notNullable().defaultTo('before,on,after');
    t.string('time', 5).notNullable().defaultTo('10:00');
    t.string('channel', 10).notNullable().defaultTo('WhatsApp');
    t.string('message', 500).notNullable();
    t.string('last_run', 10).notNullable().defaultTo('');
  });
  await knex.schema.createTable('reminders', (t) => {
    t.increments('id');
    ref(t, 'property_id', 'properties').notNullable();
    ref(t, 'stay_id', 'stays'); // empty for an app fee reminder to an admin
    t.string('month', 7);
    t.string('channel', 10).notNullable();
    t.string('message', 600).notNullable();
    t.string('status', 10).notNullable(); // sent, failed
    t.string('once_key', 60).unique(); // stops the scheduler sending twice in a day
    t.string('created_at', 24).notNullable();
    t.index(['stay_id']);
  });
  await knex.schema.createTable('codes', (t) => {
    t.increments('id');
    t.string('target', 160).notNullable(); // mobile number or email
    t.string('purpose', 10).notNullable(); // login, reset
    t.string('hash', 64).notNullable();
    t.integer('attempts').notNullable().defaultTo(0);
    t.bigInteger('created_ms').notNullable();
    t.index(['target', 'purpose']);
  });
}

export async function down(knex) {
  for (const t of ['codes', 'reminders', 'reminder_settings', 'complaint_events', 'complaints', 'staff', 'expenses', 'payments', 'charges', 'stays', 'units', 'rooms', 'room_types', 'floors', 'app_payments', 'property_pauses', 'property_fees', 'properties', 'users']) await knex.schema.dropTableIfExists(t);
}
