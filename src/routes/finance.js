import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { query, queryOne, transaction } from '../db.js';
import { requireRole } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';
import { logActivity } from '../utils/activity.js';

const router = Router();
const financeRoles = requireRole('admin', 'bursar', 'cashier');
const managers = requireRole('admin', 'bursar');
const admins = requireRole('admin');
router.use(financeRoles);

const levels = ['Nursery', 'Primary', 'JSS', 'SSS'];
const terms = ['First Term', 'Second Term', 'Third Term'];
const money = z.coerce.number().finite().positive().max(1000000000);
const period = { academicYear: z.string().trim().min(4).max(20), term: z.enum(terms) };

async function audit(db, user, action, entityType, entityId, details = {}) {
  await db.query(
    `insert into financial_audit_logs(user_id,user_name,role,action,entity_type,entity_id,details)
     values($1,$2,$3,$4,$5,$6,$7::jsonb)`,
    [user.id, user.name, user.role, action, entityType, entityId || null, JSON.stringify(details)]
  );
}

function ref(prefix) {
  const stamp = new Date().toISOString().slice(0,10).replaceAll('-','');
  return `${prefix}-${stamp}-${randomUUID().slice(0,8).toUpperCase()}`;
}

async function refreshInvoice(db, invoiceId) {
  await db.query(
    `update student_invoices i
        set amount_paid = coalesce((
              select sum(a.amount) from payment_allocations a
              join payments p on p.id = a.payment_id
              where a.invoice_id = i.id and p.status = 'posted'
            ),0),
            updated_at = now()
      where i.id = $1`,
    [invoiceId]
  );
  await db.query(
    `update student_invoices
        set balance = greatest(total_amount - amount_paid,0),
            status = case
              when total_amount <= amount_paid then 'paid'
              when amount_paid > 0 then 'partially_paid'
              else 'issued'
            end
      where id = $1 and status <> 'cancelled'`,
    [invoiceId]
  );
}

router.get('/overview', async (req, res) => {
  const year = String(req.query.year || '');
  const term = String(req.query.term || '');
  const [summary, recent, settings] = await Promise.all([
    queryOne(
      `select count(*)::int as invoices,
              coalesce(sum(total_amount),0)::numeric(14,2) as billed,
              coalesce(sum(amount_paid),0)::numeric(14,2) as collected,
              coalesce(sum(balance),0)::numeric(14,2) as outstanding,
              count(*) filter (where status = 'paid')::int as paid_count,
              count(*) filter (where status in ('issued','partially_paid','overdue'))::int as owing_count
         from student_invoices
        where ($1 = '' or academic_year = $1) and ($2 = '' or term = $2)`,
      [year, term]
    ),
    query(
      `select p.id,p.receipt_no as "receiptNo",p.amount,p.method,p.paid_at as "paidAt",
              s.full_name as "studentName",s.admission_no as "admissionNo"
         from payments p join students s on s.id=p.student_id
        where p.status='posted' order by p.paid_at desc limit 8`
    ),
    queryOne('select arrears_policy as "arrearsPolicy" from finance_settings where id=1'),
  ]);
  res.json({ summary, recentPayments: recent.rows, settings });
});

router.get('/categories', async (_req, res) => {
  const { rows } = await query('select id,name,description,allow_installments as "allowInstallments",is_active as "isActive" from fee_categories order by name');
  res.json({ data: rows });
});

router.post('/categories', managers, async (req, res) => {
  const body = z.object({
    name: z.string().trim().min(2).max(80),
    description: z.string().trim().max(250).default(''),
    allowInstallments: z.boolean().default(true),
  }).parse(req.body);
  const row = await queryOne(
    `insert into fee_categories(name,description,allow_installments,created_by)
     values($1,$2,$3,$4)
     returning id,name,description,allow_installments as "allowInstallments",is_active as "isActive"`,
    [body.name, body.description, body.allowInstallments, req.user.id]
  );
  await logActivity(req.user, 'Fee category created', body.name);
  await audit(queryClient(), req.user, 'category.created', 'fee_category', row.id, body);
  res.status(201).json(row);
});

function queryClient() { return { query: (...args) => query(...args) }; }

router.patch('/categories/:id', managers, async (req, res) => {
  const body = z.object({
    name: z.string().trim().min(2).max(80).optional(),
    description: z.string().trim().max(250).optional(),
    allowInstallments: z.boolean().optional(),
    isActive: z.boolean().optional(),
  }).parse(req.body);
  const row = await queryOne(
    `update fee_categories set
       name=coalesce($1,name), description=coalesce($2,description),
       allow_installments=coalesce($3,allow_installments),
       is_active=coalesce($4,is_active), updated_at=now()
     where id=$5
     returning id,name,description,allow_installments as "allowInstallments",is_active as "isActive"`,
    [body.name ?? null, body.description ?? null, body.allowInstallments ?? null, body.isActive ?? null, req.params.id]
  );
  if (!row) throw httpError(404, 'Fee category not found.');
  await logActivity(req.user, 'Fee category updated', row.name);
  res.json(row);
});

router.get('/structures', async (req, res) => {
  const { rows } = await query(
    `select f.id,f.level,f.academic_year as "academicYear",f.term,f.title,f.status,
            f.due_date as "dueDate",coalesce(json_agg(json_build_object(
              'id',i.id,'categoryId',i.category_id,'categoryName',c.name,
              'description',i.description,'amount',i.amount,
              'allowInstallments',i.allow_installments
            ) order by i.sort_order) filter(where i.id is not null),'[]') as items
       from fee_structures f
       left join fee_structure_items i on i.structure_id=f.id
       left join fee_categories c on c.id=i.category_id
      where ($1='' or f.academic_year=$1) and ($2='' or f.term=$2)
      group by f.id order by f.academic_year desc,f.term,f.level`,
    [String(req.query.year || ''), String(req.query.term || '')]
  );
  res.json({ data: rows });
});

const structureSchema = z.object({
  level: z.enum(levels),
  ...period,
  title: z.string().trim().min(2).max(100),
  dueDate: z.string().date().nullable().optional(),
  items: z.array(z.object({
    categoryId: z.string().uuid(),
    description: z.string().trim().max(200).default(''),
    amount: money,
    allowInstallments: z.boolean().default(true),
  })).min(1),
});

router.post('/structures', managers, async (req, res) => {
  const body = structureSchema.parse(req.body);
  const result = await transaction(async (db) => {
    const structure = await db.query(
      `insert into fee_structures(level,academic_year,term,title,due_date,created_by)
       values($1,$2,$3,$4,$5,$6)
       on conflict(level,academic_year,term) do update
         set title=excluded.title,due_date=excluded.due_date,
             status=case when fee_structures.status='published' then 'draft' else fee_structures.status end,
             updated_at=now()
       returning id,status`,
      [body.level, body.academicYear, body.term, body.title, body.dueDate || null, req.user.id]
    );
    const id = structure.rows[0].id;
    const existingInvoices = await db.query('select count(*)::int as count from student_invoices where structure_id=$1', [id]);
    if (existingInvoices.rows[0].count > 0) throw httpError(409, 'This structure already has issued invoices. Create a new academic period instead of changing historical charges.');
    await db.query('delete from fee_structure_items where structure_id=$1', [id]);
    for (let index=0; index<body.items.length; index++) {
      const item = body.items[index];
      await db.query(
        `insert into fee_structure_items(structure_id,category_id,description,amount,allow_installments,sort_order)
         values($1,$2,$3,$4,$5,$6)`,
        [id,item.categoryId,item.description,item.amount,item.allowInstallments,index]
      );
    }
    await audit(db,req.user,'structure.saved','fee_structure',id,{level:body.level,academicYear:body.academicYear,term:body.term});
    return { id, status: structure.rows[0].status };
  });
  await logActivity(req.user,'Fee structure saved',`${body.level} / ${body.term} / ${body.academicYear}`);
  res.status(201).json(result);
});

router.post('/structures/:id/publish', managers, async (req,res) => {
  const row = await queryOne(
    `update fee_structures f set status='published',published_by=$1,updated_at=now()
      where f.id=$2 and exists(select 1 from fee_structure_items i where i.structure_id=f.id)
      returning f.id,f.level,f.academic_year as "academicYear",f.term`,
    [req.user.id,req.params.id]
  );
  if (!row) throw httpError(404,'Fee structure not found or has no charge items.');
  await logActivity(req.user,'Fee structure published',`${row.level} / ${row.term} / ${row.academicYear}`);
  res.json({ok:true});
});

router.post('/invoices/generate', managers, async (req,res) => {
  const body = z.object({ level:z.enum(levels), ...period, classId:z.string().uuid().optional() }).parse(req.body);
  const result = await transaction(async (db) => {
    const structure = await db.query(
      `select * from fee_structures
       where level=$1 and academic_year=$2 and term=$3 and status='published'
       for update`,
      [body.level,body.academicYear,body.term]
    );
    if (!structure.rows[0]) throw httpError(409,'Publish a fee structure for this section and term before generating invoices.');
    const fee = structure.rows[0];
    fee.items = (await db.query(
      `select i.category_id as "categoryId",c.name as "categoryName",i.description,
              i.amount,i.allow_installments as "allowInstallments"
         from fee_structure_items i join fee_categories c on c.id=i.category_id
        where i.structure_id=$1 order by i.sort_order`,
      [fee.id]
    )).rows;
    if (!fee.items.length) throw httpError(409,'The published fee structure has no charge items.');
    const policy = (await db.query('select arrears_policy from finance_settings where id=1')).rows[0]?.arrears_policy;
    if (policy === 'block_new_invoice') {
      const arrears = await db.query(
        `select count(*)::int as count from student_invoices
          where balance > 0 and status <> 'cancelled'
            and (academic_year < $1 or (academic_year = $1 and
              case term when 'First Term' then 1 when 'Second Term' then 2 else 3 end <
              case $2 when 'First Term' then 1 when 'Second Term' then 2 else 3 end))
            and student_id in (
              select s.id from students s join classes c on c.id=s.class_id
               where c.level=$3 and s.status='Active' and ($4::uuid is null or s.class_id=$4)
            )`,
        [body.academicYear,body.term,body.level,body.classId || null]
      );
      if (arrears.rows[0].count > 0) throw httpError(409, `Invoice generation blocked: ${arrears.rows[0].count} student(s) have unpaid earlier-term balances. Review arrears first.`);
    }
    const students = await db.query(
      `select s.id from students s join classes c on c.id=s.class_id
       where c.level=$1 and s.status='Active' and ($2::uuid is null or s.class_id=$2)
       order by s.admission_no for update of s`,
      [body.level,body.classId || null]
    );
    let created=0, skipped=0;
    const total = fee.items.reduce((sum,item)=>sum+Number(item.amount),0);
    for (const student of students.rows) {
      const invoiceNo = ref('INV');
      const inserted = await db.query(
        `insert into student_invoices(invoice_no,student_id,structure_id,education_level,academic_year,term,
          subtotal,total_amount,amount_paid,balance,due_date,fee_snapshot,issued_by)
         values($1,$2,$3,$4,$5,$6,$7,$7,0,$7,$8,$9::jsonb,$10)
         on conflict(student_id,academic_year,term) do nothing returning id`,
        [invoiceNo,student.id,fee.id,body.level,body.academicYear,body.term,total,fee.due_date,JSON.stringify(fee.items),req.user.id]
      );
      if (!inserted.rows[0]) { skipped++; continue; }
      for (const item of fee.items) {
        await db.query(
          `insert into invoice_items(invoice_id,category_id,category_name,description,amount,allow_installments)
           values($1,$2,$3,$4,$5,$6)`,
          [inserted.rows[0].id,item.categoryId,item.categoryName,item.description,item.amount,item.allowInstallments]
        );
      }
      created++;
    }
    await audit(db,req.user,'invoices.generated','student_invoice',null,{level:body.level,academicYear:body.academicYear,term:body.term,created,skipped});
    return {created,skipped,totalStudents:students.rows.length};
  });
  await logActivity(req.user,'Invoices generated',JSON.stringify({level:body.level,...body, ...result}));
  res.status(201).json(result);
});

router.get('/invoices', async (req,res) => {
  const {rows}=await query(
    `select i.id,i.student_id as "studentId",i.invoice_no as "invoiceNo",i.academic_year as "academicYear",i.term,
      i.education_level as level,i.total_amount as "totalAmount",i.amount_paid as "amountPaid",
      i.balance,i.status,i.due_date as "dueDate",s.full_name as "studentName",
      s.admission_no as "admissionNo",c.name as "className"
     from student_invoices i join students s on s.id=i.student_id join classes c on c.id=s.class_id
     where ($1='' or i.academic_year=$1) and ($2='' or i.term=$2)
       and ($3='' or i.education_level=$3)
       and ($4='' or s.admission_no ilike '%'||$4||'%' or s.full_name ilike '%'||$4||'%')
     order by i.issued_at desc limit 500`,
    [String(req.query.year||''),String(req.query.term||''),String(req.query.level||''),String(req.query.q||'')]
  );
  res.json({data:rows});
});

router.get('/invoices/:id', async (req,res) => {
  const invoice=await queryOne(
    `select i.*,i.invoice_no as "invoiceNo",i.academic_year as "academicYear",
      i.education_level as level,i.total_amount as "totalAmount",i.amount_paid as "amountPaid",
      s.full_name as "studentName",s.admission_no as "admissionNo",s.id as "studentId",
      c.name as "className"
     from student_invoices i join students s on s.id=i.student_id join classes c on c.id=s.class_id
     where i.id=$1`,[req.params.id]
  );
  if(!invoice) throw httpError(404,'Invoice not found.');
  const [items,payments,adjustments]=await Promise.all([
    query('select category_name as "categoryName",description,amount,allow_installments as "allowInstallments" from invoice_items where invoice_id=$1 order by created_at',[req.params.id]),
    query(`select p.receipt_no as "receiptNo",p.amount,p.method,p.paid_at as "paidAt",a.amount as "allocatedAmount"
      from payment_allocations a join payments p on p.id=a.payment_id
      where a.invoice_id=$1 and p.status='posted' order by p.paid_at`,[req.params.id]),
    query(`select id,adjustment_type as "adjustmentType",description,amount,status,created_at as "createdAt"
      from financial_adjustments where invoice_id=$1 order by created_at desc`,[req.params.id])
  ]);
  res.json({invoice,items:items.rows,payments:payments.rows,adjustments:adjustments.rows});
});

router.post('/payments', financeRoles, async (req,res) => {
  const body=z.object({
    studentId:z.string().uuid(), invoiceId:z.string().uuid().optional(),
    amount:money, method:z.enum(['Cash','Bank transfer','POS','Cheque','Other']),
    reference:z.string().trim().max(100).default(''),notes:z.string().trim().max(500).default(''),
    idempotencyKey:z.string().trim().min(8).max(100).optional(),
  }).parse(req.body);
  const result=await transaction(async(db)=>{
    if(body.idempotencyKey){
      const old=await db.query('select id,receipt_no as "receiptNo" from payments where idempotency_key=$1',[body.idempotencyKey]);
      if(old.rows[0]) return {...old.rows[0],duplicate:true};
    }
    let invoice=null, allocated=0;
    if(body.invoiceId){
      const found=await db.query('select * from student_invoices where id=$1 for update',[body.invoiceId]);
      invoice=found.rows[0];
      if(!invoice) throw httpError(404,'Invoice not found.');
      if(invoice.student_id!==body.studentId) throw httpError(400,'The invoice does not belong to this student.');
      if(invoice.status==='cancelled') throw httpError(409,'This invoice is cancelled.');
      const itemRules=await db.query('select bool_and(allow_installments) as allowed from invoice_items where invoice_id=$1',[invoice.id]);
      const balance=Number(invoice.balance);
      if(body.amount<balance && itemRules.rows[0].allowed===false) throw httpError(400,'This invoice does not allow instalment payments. Record the full outstanding balance.');
      allocated=Math.min(body.amount,balance);
    }
    const unallocated=Number((body.amount-allocated).toFixed(2));
    const payment=await db.query(
      `insert into payments(receipt_no,student_id,amount,unallocated_amount,method,reference,notes,received_by,idempotency_key)
       values($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id,receipt_no as "receiptNo",amount,unallocated_amount as "unallocatedAmount"`,
      [ref('RCT'),body.studentId,body.amount,unallocated,body.method,body.reference,body.notes,req.user.id,body.idempotencyKey||null]
    );
    if(invoice&&allocated>0){
      await db.query('insert into payment_allocations(payment_id,invoice_id,amount,allocated_by) values($1,$2,$3,$4)',[payment.rows[0].id,invoice.id,allocated,req.user.id]);
      await refreshInvoice(db,invoice.id);
    }
    await audit(db,req.user,'payment.received','payment',payment.rows[0].id,{amount:body.amount,invoiceId:body.invoiceId||null,allocated,unallocated,method:body.method});
    return payment.rows[0];
  });
  await logActivity(req.user,'Payment received',`${result.receiptNo} / ₦${body.amount}`);
  res.status(201).json(result);
});

router.post('/payments/:id/allocate', managers, async(req,res)=>{
  const body=z.object({invoiceId:z.string().uuid(),amount:money}).parse(req.body);
  await transaction(async(db)=>{
    const p=(await db.query('select * from payments where id=$1 for update',[req.params.id])).rows[0];
    if(!p||p.status!=='posted') throw httpError(404,'Active payment not found.');
    const invoice=(await db.query('select * from student_invoices where id=$1 for update',[body.invoiceId])).rows[0];
    if(!invoice||invoice.student_id!==p.student_id) throw httpError(400,'Invoice does not belong to this payment student.');
    if(body.amount>Number(p.unallocated_amount)) throw httpError(400,'Amount exceeds the unallocated student credit.');
    if(body.amount>Number(invoice.balance)) throw httpError(400,'Amount exceeds the invoice balance.');
    const rules=(await db.query('select bool_and(allow_installments) as allowed from invoice_items where invoice_id=$1',[invoice.id])).rows[0];
    if(body.amount<Number(invoice.balance)&&rules.allowed===false) throw httpError(400,'This invoice does not allow instalment payments.');
    await db.query('insert into payment_allocations(payment_id,invoice_id,amount,allocated_by) values($1,$2,$3,$4)',[p.id,invoice.id,body.amount,req.user.id]);
    await db.query('update payments set unallocated_amount=unallocated_amount-$1 where id=$2',[body.amount,p.id]);
    await refreshInvoice(db,invoice.id);
    await audit(db,req.user,'payment.allocated','payment',p.id,{invoiceId:invoice.id,amount:body.amount});
  });
  res.json({ok:true});
});

router.get('/payments', async(req,res)=>{
  const {rows}=await query(
    `select p.id,p.receipt_no as "receiptNo",p.amount,p.unallocated_amount as "unallocatedAmount",
      p.method,p.reference,p.notes,p.status,p.paid_at as "paidAt",s.full_name as "studentName",
      s.admission_no as "admissionNo",u.name as "receivedBy"
     from payments p join students s on s.id=p.student_id
     left join users u on u.id=p.received_by
     where ($1='' or s.admission_no ilike '%'||$1||'%' or s.full_name ilike '%'||$1||'%')
     order by p.paid_at desc limit 500`,[String(req.query.q||'')]
  );
  res.json({data:rows});
});

router.post('/payments/:id/reverse', managers, async(req,res)=>{
  const {reason}=z.object({reason:z.string().trim().min(5).max(300)}).parse(req.body);
  await transaction(async(db)=>{
    const p=(await db.query('select * from payments where id=$1 for update',[req.params.id])).rows[0];
    if(!p||p.status!=='posted') throw httpError(404,'Active payment not found.');
    const allocations=(await db.query('select invoice_id,amount from payment_allocations where payment_id=$1',[p.id])).rows;
    await db.query('insert into payment_reversals(payment_id,reason,reversed_by) values($1,$2,$3)',[p.id,reason,req.user.id]);
    await db.query("update payments set status='reversed',unallocated_amount=0 where id=$1",[p.id]);
    for(const a of allocations) await refreshInvoice(db,a.invoice_id);
    await audit(db,req.user,'payment.reversed','payment',p.id,{reason,amount:p.amount});
  });
  await logActivity(req.user,'Payment reversed',req.params.id);
  res.json({ok:true});
});

router.get('/students/:id/statement',async(req,res)=>{
  const student=await queryOne('select s.id,s.full_name as "fullName",s.admission_no as "admissionNo",c.name as "className",c.level from students s join classes c on c.id=s.class_id where s.id=$1',[req.params.id]);
  if(!student) throw httpError(404,'Student not found.');
  const [invoices,payments]=await Promise.all([
    query(`select id,invoice_no as "invoiceNo",academic_year as "academicYear",term,total_amount as "totalAmount",amount_paid as "amountPaid",balance,status from student_invoices where student_id=$1 order by issued_at desc`,[req.params.id]),
    query(`select id,receipt_no as "receiptNo",amount,unallocated_amount as "unallocatedAmount",method,reference,status,paid_at as "paidAt" from payments where student_id=$1 order by paid_at desc`,[req.params.id])
  ]);
  const credit=payments.rows.filter(p=>p.status==='posted').reduce((n,p)=>n+Number(p.unallocatedAmount),0);
  res.json({student,invoices:invoices.rows,payments:payments.rows,unallocatedCredit:Number(credit.toFixed(2))});
});


router.post('/invoices/:id/adjustments', managers, async(req,res)=>{
  const body=z.object({
    adjustmentType:z.enum(['discount','waiver','charge']),
    description:z.string().trim().min(4).max(250),
    amount:money,
  }).parse(req.body);
  const row=await transaction(async(db)=>{
    const invoice=(await db.query('select * from student_invoices where id=$1 for update',[req.params.id])).rows[0];
    if(!invoice) throw httpError(404,'Invoice not found.');
    if(Number(invoice.amount_paid)>0) throw httpError(409,'Adjustments must be approved before payments are allocated. Contact the administrator for a reviewed correction.');
    if(body.adjustmentType!=='charge' && body.amount>Number(invoice.total_amount)) throw httpError(400,'Discount or waiver cannot exceed the invoice total.');
    const result=await db.query(
      `insert into financial_adjustments(invoice_id,adjustment_type,description,amount,requested_by)
       values($1,$2,$3,$4,$5) returning id,status`,
      [invoice.id,body.adjustmentType,body.description,body.amount,req.user.id]
    );
    await audit(db,req.user,'adjustment.requested','invoice',invoice.id,body);
    return result.rows[0];
  });
  await logActivity(req.user,'Financial adjustment requested',body.description);
  res.status(201).json(row);
});

router.patch('/adjustments/:id/decision', admins, async(req,res)=>{
  const body=z.object({decision:z.enum(['approved','rejected'])}).parse(req.body);
  await transaction(async(db)=>{
    const adjustment=(await db.query('select * from financial_adjustments where id=$1 for update',[req.params.id])).rows[0];
    if(!adjustment) throw httpError(404,'Adjustment not found.');
    if(adjustment.status!=='pending') throw httpError(409,'This adjustment has already been decided.');
    await db.query(
      `update financial_adjustments set status=$1,approved_by=$2,decided_at=now() where id=$3`,
      [body.decision,req.user.id,adjustment.id]
    );
    if(body.decision==='approved'){
      const sums=(await db.query(
        `select coalesce(sum(amount) filter(where adjustment_type='charge'),0) as charges,
                coalesce(sum(amount) filter(where adjustment_type in ('discount','waiver')),0) as discounts
           from financial_adjustments where invoice_id=$1 and status='approved'`,
        [adjustment.invoice_id]
      )).rows[0];
      await db.query(
        `update student_invoices set discount_total=$1,total_amount=greatest(subtotal+$2-$1,0),
          balance=greatest(subtotal+$2-$1-amount_paid,0),
          status=case when greatest(subtotal+$2-$1,0)<=amount_paid then 'paid'
                      when amount_paid>0 then 'partially_paid' else 'issued' end,
          updated_at=now() where id=$3`,
        [sums.discounts,sums.charges,adjustment.invoice_id]
      );
    }
    await audit(db,req.user,'adjustment.'+body.decision,'invoice',adjustment.invoice_id,{adjustmentId:adjustment.id});
  });
  await logActivity(req.user,'Financial adjustment '+body.decision,req.params.id);
  res.json({ok:true});
});

router.get('/settings',async(_req,res)=>{
  res.json(await queryOne('select arrears_policy as "arrearsPolicy",updated_at as "updatedAt" from finance_settings where id=1'));
});
router.put('/settings',managers,async(req,res)=>{
  const {arrearsPolicy}=z.object({arrearsPolicy:z.enum(['carry_forward','manual_review','block_new_invoice'])}).parse(req.body);
  const row=await queryOne('update finance_settings set arrears_policy=$1,updated_by=$2,updated_at=now() where id=1 returning arrears_policy as "arrearsPolicy",updated_at as "updatedAt"',[arrearsPolicy,req.user.id]);
  await logActivity(req.user,'Arrears policy updated',arrearsPolicy);
  res.json(row);
});

router.get('/staff',admins,async(_req,res)=>{
  const {rows}=await query("select id,name,email,phone,status,role from users where role in ('bursar','cashier') order by name");
  res.json({data:rows});
});
router.post('/staff',admins,async(req,res)=>{
  const body=z.object({name:z.string().trim().min(2),email:z.string().trim().email(),phone:z.string().trim().max(40).default(''),password:z.string().min(8),role:z.enum(['bursar','cashier'])}).parse(req.body);
  const bcrypt=(await import('bcryptjs')).default;
  const hash=await bcrypt.hash(body.password,10);
  const row=await queryOne(
    `insert into users(role,name,email,password_hash,phone,status)
     values($1,$2,$3,$4,$5,'active') returning id,name,email,phone,status,role`,
    [body.role,body.name,body.email.toLowerCase(),hash,body.phone]
  );
  await logActivity(req.user,`${body.role} account created`,body.name);
  res.status(201).json(row);
});

router.get('/audit',admins,async(_req,res)=>{
  const {rows}=await query(
    `select id,user_name as "userName",role,action,entity_type as "entityType",
      entity_id as "entityId",details,created_at as "createdAt"
     from financial_audit_logs order by created_at desc limit 200`
  );
  res.json({data:rows});
});

export default router;
