const express = require('express');
const nodemailer = require('nodemailer');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
require('dotenv').config();
const path = require('path');
const { timeStamp } = require('console');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json());

// Serve static files (HTML ,CSS,JS) ----Add this
app.use(express.static(path.join(__dirname)));

// Serve index.html at root route
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

// Rate limiting for OTP requests
const otpLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 5, // limit each IP to 5 requests per windowMs
    message: {
        error: 'Too many OTP requests from this IP, please try again later.'
    }
});

// In-memory storage for OTPs (use Redis in production)
const otpStore = new Map();

// Email transporter configuration
const createTransporter = () => {
    return nodemailer.createTransport({
        service: 'gmail',
        auth: {
            user: process.env.EMAIL_USER,
            pass: process.env.EMAIL_APP_PASSWORD
        }
    });
};



// Generate 6-digit OTP
const generateOTP = () => {
    return Math.floor(100000 + Math.random() * 900000).toString();
};

// Email template for OTP
const getOTPEmailTemplate = (otp, type) => {
    const isSignup = type === 'signup';
    return `
    <!DOCTYPE html>
    <html>
    <head>
        <style>
            body {
                font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
                line-height: 1.6;
                color: #333;
                max-width: 600px;
                margin: 0 auto;
                padding: 20px;
            }
            .container {
                background: linear-gradient(135deg,  #667eea 0%,  #764ba2 100%);
                border-radius: 15px;
                padding: 30px;
                text-align: center;
                color: white;
            }
            .otp-box {
                background: white;
                color: #333;
                padding: 20px;
                border-radius: 10px;
                margin: 20px 0;
                font-size: 24px;
                font-weight: bold;
                letter-spacing: 3px;

            }
            .footer {
                margin-top: 20px;
                font-size: 14px;
                opacity: 0.9;
            }
        </style>
    </head>
<body>
<div class="container">
    <h2>${isSignup ? 'Welcome! Verify Your Email' : 'Login Verification'}</h2>
    <p>${isSignup ? 'Thank you for signing up! Use the OTP below to verify your email address.' : 'Please use the OTP below to complete your login.'}</p>

    <div class="otp-box">
        ${otp}
    </div>

    <p><strong>This OTP will expire in 2 minutes.</strong></p>

    <div class="footer">
        <p>If you didn't request this ${isSignup ? 'verification' : 'login'}, please ignore this email.</p>
        <p>For security reasons, please do not share this OTP with anyone.</p>
    </div>
</div>
</body>
</html>
`;
};

//API Routes
//Health Check
app.get('/api/health',(req, res) => {
    res.json({
        status:'Server is running',
        timeStamp:new Date().toISOString()
    });
});

// Send OTP endpoint
app.post('/api/send-otp', otpLimiter, async (req, res) => {
    try{
        const { email, type } = req.body;

    // Validate input
    if (!email || !type) {
        return res.status(400).json({
            success: false,
            message: 'Email and type are required'
        });
    }

    // Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
        return res.status(400).json({
            success: false,
            message: 'Invalid email format'
        });
    }

    // Generate OTP
    const otp = generateOTP();

    // Store OTP with expiration (2 minutes)
    const otpData = {
        otp,
        email,
        type,
        createdAt: Date.now(),
        expiresAt: Date.now() + 2 * 60 * 1000 // 2 minutes
    };
    
    otpStore.set(email, otpData);

    // Create transporter
    const transporter = createTransporter();

    // Email options
    const mailOptions = {
        from: {
            name: 'YashaswiniS',
            address: process.env.EMAIL_USER
        },
        to: email,
        subject: type === 'signup' ? 'Verify Your Email - OTP Code' : 'Login Verification - OTP Code',
        html: getOTPEmailTemplate(otp, type)
    };

    // Send email
    await transporter.sendMail(mailOptions);

    console.log(`OTP sent successfully to ${email}`);
    console.log(`Generated OTP: ${otp} (expires in 2 minutes)`);
    
    res.json({
        success: true,
        message: 'OTP sent successfully',
        otp: otp, // Remove this in production
        expiration: 120 // seconds
    });

    } catch (error) {
    console.error("Error sending OTP:", error);

    let errorMessage = 'Failed to send OTP';

    // Handle specific email errors
    if (error.code === 'EAUTH') {
        errorMessage = 'Email authentication failed. Please check your credentials.';
    } else if (error.code === 'ENOTFOUND') {
        errorMessage = 'Network error. Please check your internet connection.';
    } else if (error.responseCode === 550) {
        errorMessage = 'Invalid recipient email address.';
    }

    res.status(500).json({
        success: false,
        message: errorMessage,
        error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
}
});

// Verify OTP endpoint
app.post('/api/verify-otp', async (req, res) => {
    try {
        const { email, otp, type } = req.body;

        // Validate input
        if (!email || !otp || !type) {
            return res.status(400).json({
                success: false,
                message: 'Email, OTP, and type are required'
            });
        }

        // Get stored OTP data
        const storedOTPData = otpStore.get(email);

        if (!storedOTPData) {
            return res.status(400).json({
                success: false,
                message: 'No OTP found for this email'
            });
        }

        // Check if OTP has expired
        if (Date.now() > storedOTPData.expiresAt) {
            otpStore.delete(email);
            return res.status(400).json({
                success: false,
                message: 'OTP has expired'
            });
        }

        // Verify OTP 
        if (storedOTPData.otp !== otp) {
            return res.status(400).json({
                success: false,
                message: 'Invalid OTP'
            });
        }

        // Verify type matches
        if (storedOTPData.type !== type) {
            return res.status(400).json({
                success: false,
                message: 'OTP type mismatch'
            });
        }

        // OTP is valid - remove it from storage
        otpStore.delete(email);

        console.log(`OTP verified successfully for ${email}`);

        res.json({
            success: true,
            message: 'OTP verified successfully'
        });

    } catch (error) {
        console.error("Error verifying OTP:", error);
        res.status(500).json({
            success: false,
            message: 'Failed to verify OTP',
            error:process.env.NODE_ENV === 'development' ? error.message : undefined    
        });
    }
});

// Clean up expired OTPs every minute
setInterval(() => {
    const now = Date.now();
    for (const [email, otpData] of otpStore.entries()) {
        if (now > otpData.expiresAt) {
            otpStore.delete(email);
            console.log(`Cleaned up expired OTP for ${email}`);
        }
    }
}, 60000); // 60 seconds

// Error handling middleware
app.use((error, req, res, next) => {
    console.error('Server Error:', error);
    res.status(500).json({
        success: false,
        message: 'Internal server error',
        error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
});

// 404 handler - for undefined routes

app.use((req, res) => {
    res.status(404).json({
        success: false,
        message: 'Route not found'
    });
});


// Start server
app.listen(PORT, () => {
    console.log(`
╔═══════════════════════════════════════════════════╗
║                SERVER STARTED                    ║
╠═══════════════════════════════════════════════════╣
║ Port: ${PORT.toString().padEnd(30)} ║
║ Environment: ${(process.env.NODE_ENV || 'development').padEnd(21)} ║
║ Email Service: Gmail${' '.repeat(15)} ║
╚═══════════════════════════════════════════════════╝

Make sure to set up your environment variables:
  - EMAIL_USER (your email address)
  - EMAIL_APP_PASSWORD (email App Password)

API Endpoints:
  - GET /api/health
  - POST /api/send-otp
  - POST /api/verify-otp

Server is ready to handle requests!
    `);
});