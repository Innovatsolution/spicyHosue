import { Router } from 'express';
import { check } from '../validate.js';
import { propertyOf } from '../middleware/auth.js';
import { addComplaint, complaintRule } from '../services/complaints.js';
import { chooseMeal, choiceRule, foodFor } from '../services/food.js';
import { noticeRule } from '../services/notice.js';
import { giveNotice, residentHome } from '../services/residents.js';
import { onePhoto } from '../uploads.js';

export const user = Router();

user.get('/home', async (req, res) => {
  const property = await propertyOf(req.user);
  const [home, food] = await Promise.all([residentHome(property, req.user), foodFor(property, req.user.id)]);
  res.json({ name: req.user.name, ...home, food, property: { name: property.name, type: property.type } });
});

user.put('/food', async (req, res) => {
  const property = await propertyOf(req.user);
  await chooseMeal(property, req.user.id, check(choiceRule, req.body));
  res.json({ food: await foodFor(property, req.user.id) });
});

user.put('/notice', async (req, res) => res.json({ notice: await giveNotice(await propertyOf(req.user), req.user, check(noticeRule, req.body)) }));

user.post('/complaints', onePhoto, async (req, res) => {
  const property = await propertyOf(req.user);
  const { places, categories } = await residentHome(property, req.user);
  const b = check(complaintRule(places, categories), req.body);
  res.status(201).json({ number: await addComplaint(property, b, req.file, { user_id: req.user.id, name: req.user.name, phone: req.user.phone, via_link: false }) });
});
