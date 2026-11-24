require('dotenv').config();
console.log('🔍 Simple Test Starting...');

const { MongoClient } = require('mongodb');

const mongoUri = process.env.MONGODB_URI /* Phase 2: hardcoded Atlas URI removed */;

async function simpleTest() {
  try {
    console.log('🔗 Connecting to MongoDB...');
    const client = await MongoClient.connect(mongoUri);
    console.log('✅ Connected successfully');
    
    const db = client.db('HospitalManagementSystem');
    const collection = db.collection('pathologyreports');
    
    const count = await collection.countDocuments();
    console.log(`📊 Total documents: ${count}`);
    
    const docs = await collection.find({}).toArray();
    console.log(`📄 Found ${docs.length} documents`);
    
    docs.forEach((doc, index) => {
      console.log(`${index + 1}. ${doc.reportId} - ${doc.receiptNo}`);
    });
    
    await client.close();
    console.log('✅ Test completed');
    
  } catch (error) {
    console.error('❌ Error:', error.message);
  }
}

simpleTest();
