/**
 * Run this ONCE to create iyzico Subscription Product and Pricing Plans.
 * After running, copy the reference codes into your .env file.
 *
 * Usage: node setup-iyzico.js
 *
 * NOTE: If this fails with "Sistem hatası", your sandbox account may need
 * subscription feature enabled. In that case, create the plans manually:
 *   1. Log in to https://sandbox-merchant.iyzipay.com
 *   2. Go to Abonelik > Ürünler > Yeni Ürün
 *   3. Create product "Cevaplarız Abonelik"
 *   4. Add two pricing plans:
 *      - "Starter Aylık"  — ₺149/ay — MONTHLY — RECURRING
 *      - "Pro Aylık"      — ₺299/ay — MONTHLY — RECURRING
 *   5. Copy the reference codes to your .env file
 */
require('dotenv').config();
const Iyzipay = require('iyzipay');

const iyzipay = new Iyzipay({
  apiKey: process.env.IYZICO_API_KEY,
  secretKey: process.env.IYZICO_SECRET_KEY,
  uri: process.env.IYZICO_BASE_URL,
});

function createProduct() {
  return new Promise((resolve, reject) => {
    iyzipay.subscriptionProduct.create({
      locale: Iyzipay.LOCALE.TR,
      conversationId: 'setup-product-1',
      name: 'Cevaplarız Abonelik',
      description: 'Hepsiburada satıcıları için otomatik müşteri yanıt sistemi',
    }, (err, result) => {
      if (err) return reject(err);
      if (result.status !== 'success') {
        if (result.errorCode === '100001') {
          return reject(new Error(
            'Sandbox hesabınızda Abonelik özelliği etkin değil.\n\n' +
            'Lütfen sandbox merchant panelinden manuel olarak oluşturun:\n' +
            '  → https://sandbox-merchant.iyzipay.com\n' +
            '  → Abonelik > Ürünler > Yeni Ürün\n\n' +
            'Veya iyzico desteğine ulaşarak sandbox hesabınıza\n' +
            '"Abonelik" özelliğini etkinleştirmelerini isteyin.'
          ));
        }
        return reject(new Error(`${result.errorCode}: ${result.errorMessage}`));
      }
      resolve(result.referenceCode);
    });
  });
}

function createPricingPlan(productRef, name, price) {
  return new Promise((resolve, reject) => {
    iyzipay.subscriptionPricingPlan.create({
      locale: Iyzipay.LOCALE.TR,
      conversationId: `setup-plan-${Date.now()}`,
      productReferenceCode: productRef,
      name,
      price: String(price),
      currencyCode: Iyzipay.CURRENCY.TRY,
      paymentInterval: Iyzipay.PAYMENT_INTERVAL.MONTHLY,
      paymentIntervalCount: 1,
      trialPeriodDays: 0,
      planPaymentType: 'RECURRING',
    }, (err, result) => {
      if (err) return reject(err);
      if (result.status !== 'success') {
        return reject(new Error(`${result.errorCode}: ${result.errorMessage}`));
      }
      resolve(result.referenceCode);
    });
  });
}

async function main() {
  console.log('iyzico Abonelik Kurulumu');
  console.log('═'.repeat(40));
  console.log('API:', process.env.IYZICO_BASE_URL);
  console.log('API Key:', process.env.IYZICO_API_KEY?.slice(0, 24) + '...\n');

  try {
    console.log('Ürün oluşturuluyor...');
    const productRef = await createProduct();
    console.log('✓ Ürün oluşturuldu:', productRef);

    console.log('Starter planı oluşturuluyor (₺149/ay)...');
    const starterRef = await createPricingPlan(productRef, 'Starter Aylık', 149.00);
    console.log('✓ Starter planı oluşturuldu:', starterRef);

    console.log('Pro planı oluşturuluyor (₺299/ay)...');
    const proRef = await createPricingPlan(productRef, 'Pro Aylık', 299.00);
    console.log('✓ Pro planı oluşturuldu:', proRef);

    console.log('\n' + '═'.repeat(40));
    console.log('Bu değerleri .env dosyanıza kopyalayın:\n');
    console.log(`IYZICO_PRODUCT_REF=${productRef}`);
    console.log(`IYZICO_STARTER_PLAN_REF=${starterRef}`);
    console.log(`IYZICO_PRO_PLAN_REF=${proRef}`);
    console.log('═'.repeat(40) + '\n');
  } catch (err) {
    console.error('\n✗ Kurulum başarısız:\n');
    console.error(err.message || err);
    console.error('\nAlternatif: Sandbox merchant panelinden manuel oluşturun:');
    console.error('  → https://sandbox-merchant.iyzipay.com');
    process.exit(1);
  }
}

main();
