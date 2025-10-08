const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const nodemailer = require("nodemailer");
const crypto = require("crypto");
const validator = require('validator');
const socketIO = require('socket.io');
const bcrypt = require('bcryptjs');
const { type } = require('os');
require('dotenv').config();

const app = express();
const port = process.env.PORT || 2000;
const http = require('http');
const server = http.createServer(app);
const io = socketIO(server);

const jwtMiddleware = (req, res, next) => {
    const token = req.headers['authorization']?.split(' ')[1];
    if (!token) return res.status(401).send({ message: 'Access Denied. No token provided.' });

    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET || 'MYKEY');
        req.user = decoded; // Attach the decoded user data to the request object
        next();
    } catch (err) {
        res.status(400).send({ message: 'Invalid token' });
    }
};

// Email transporter configuration
const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST, 
    port: parseInt(process.env.SMTP_PORT), 
    secure: process.env.SMTP_SECURE === 'true', 
    auth: {
        user: process.env.EMAIL_USER, 
        pass: process.env.EMAIL_PASS 
    },
    tls: {
        rejectUnauthorized: false 
    }
});

// Connection to MongoDB
mongoose.connect(process.env.MONGOURL, {
    useNewUrlParser: true,
    useUnifiedTopology: true,
    tls: true, // Ensure TLS is enabled, which is often required by Atlas
    serverSelectionTimeoutMS: 5000,
}).then(() => {
    console.log('MongoDB Connected');
}).catch((error) => {
    console.error('MongoDB connection error:', error);
});

// Defining Schemas and Models
const serviceRequestSchema = new mongoose.Schema({
    customerName: { type: String, required: true },
    phoneNumber: { type: String, required: true },
    serviceType: { type: String, required: true },
    location: { type: String, required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'users' },
    status: { type: String, default: 'Pending' },
    mechanicId: { type: String },
    createdAt: { type: Date, default: Date.now }
});
const ServiceRequest = mongoose.model('ServiceRequest', serviceRequestSchema);

const usersSchema = new mongoose.Schema({
    Name: { type: String, required: true, trim: true, minlength: 2 },
    username: { type: String, required: true, trim: true, unique: true, minlength: 3 },
    mobile: {
        type: String,
        required: true,
        validate: {
            validator: v => /^\d{10}$/.test(v),
            message: 'Mobile number must be 10 digits'
        }
    },
    email: { type: String, required: true, trim: true, lowercase: true, unique: true, validate: [validator.isEmail, 'Invalid email'] },
    password: { type: String, required: true },
    userType: { type: String, default: 'Customer' }

});
const users = mongoose.model('users', usersSchema);

const mechanicSchema = new mongoose.Schema({
    Name: { type: String, required: true, trim: true, minlength: 2 },
    username: { type: String, required: true, trim: true, unique: true, minlength: 3 },
    mobile: {
        type: String,
        required: true,
        validate: {
            validator: v => /^\d{10}$/.test(v),
            message: 'Mobile number must be 10 digits'
        }
    },
    email: { type: String, required: true, trim: true, lowercase: true, unique: true, validate: [validator.isEmail, 'Invalid email'] },
    password: { type: String, required: true },
    userType: { type: String, default: 'Mechanic' },
    isAvailable: {
        type: Boolean,
        default: false,
    },
    // location:{latitude, longitude}
    latitude: { type: Number, required: true },
    longitude: { type: Number, required: true }
});
const Mechanic = mongoose.model('Mechanic', mechanicSchema, 'mechanics');


// Email notification function
const sendMechanicNotification = async (mechanicId, customerName, phoneNumber, serviceType, location) => {
    try {
        // Fetch mechanic and ensure they are available
        const mechanic = await Mechanic.findOne({ _id: mechanicId });

        // Debug the mechanic query result
        console.log('Mechanic found:', mechanic);

        if (!mechanic) {
            console.error('Mechanic not found or is not available');
            return;
        }

        const mechanicEmail = mechanic.email;

        if (!mechanicEmail || !validator.isEmail(mechanicEmail)) {
            console.error('Invalid mechanic email:', mechanicEmail);
            return;
        }

        console.log(`Sending email to: ${mechanicEmail}`);
        
        const mailOptions = {
            from: process.env.EMAIL_USER,
            to: mechanicEmail,
            subject: 'New Service Request - RoadAssist',
            html: `
                <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                    <h2 style="color: #333; text-align: center;">New Service Request</h2>
                    <div style="background-color: #f9f9f9; padding: 20px; border-radius: 8px;">
                        <p><strong>Customer Name:</strong> ${customerName}</p>
                        <p><strong>Phone Number:</strong> ${phoneNumber}</p>
                        <p><strong>Service Type:</strong> ${serviceType}</p>
                        <p><strong>Location:</strong> ${location}</p>
                        <p><strong>Request Time:</strong> ${new Date().toLocaleString()}</p>
                    </div>
                    <p style="margin-top: 20px; color: #666;">
                        Please log in to your RoadAssist account to accept or reject this service request.
                    </p>
                    <hr style="margin: 30px 0;">
                    <p style="color: #999; font-size: 12px; text-align: center;">
                        This is an automated notification from RoadAssist Service System.
                    </p>
                </div>
            `
        };

        await transporter.sendMail(mailOptions);
        console.log(`Notification email sent to ${mechanicEmail}`);
    } catch (error) {
        console.error('Error sending email notification:', error);
    }
};

// Routes
app.get('/', (req, res) => {
    res.send('Hello World');
});

app.use(express.json());
app.use(cors({
  origin: ['https://road-assists.vercel.app'],
  methods: ['GET', 'POST', 'PUT', 'DELETE'],
  credentials: true
}));

app.post('/service-request', async (req, res) => {
    const { customerName, phoneNumber, serviceType, location, userId } = req.body;
    if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
        return res.status(400).send({ message: 'Invalid or missing user ID.' });
    }
    
    try {
        const availableMechanic = await Mechanic.findOne({});

        if (!availableMechanic) {
            return res.status(404).send({ message: 'No available mechanics at the moment. Please try again later.' });
        }

        const newServiceRequest = new ServiceRequest({
            customerName,
            phoneNumber,
            serviceType,
            location,
            userId: new mongoose.Types.ObjectId(userId),  
            mechanicId: availableMechanic._id
        });

        await newServiceRequest.save();
        console.log('Service request saved:', newServiceRequest);

        // Sending email notification to mechanic
        await sendMechanicNotification(availableMechanic._id, customerName, phoneNumber, serviceType, location);

        // Send confirmation email to customer
        const customer = await users.findById(userId);
        if (customer && customer.email) {
            const customerMailOptions = {
                from: process.env.EMAIL_USER,
                to: customer.email,
                subject: 'Service Request Confirmation - RoadAssist',
                html: `
                    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                        <h2 style="color: #333; text-align: center;">Service Request Confirmed</h2>
                        <div style="background-color: #f9f9f9; padding: 20px; border-radius: 8px;">
                            <p><strong>Customer Name:</strong> ${customerName}</p>
                            <p><strong>Phone Number:</strong> ${phoneNumber}</p>
                            <p><strong>Service Type:</strong> ${serviceType}</p>
                            <p><strong>Location:</strong> ${location}</p>
                            <p><strong>Assigned Mechanic:</strong> ${availableMechanic.Name}</p>
                            <p><strong>Request Time:</strong> ${new Date().toLocaleString()}</p>
                        </div>
                        <p style="margin-top: 20px; color: #666;">
                            Your service request has been received and assigned to a mechanic. 
                            The mechanic will contact you shortly.
                        </p>
                        <hr style="margin: 30px 0;">
                        <p style="color: #999; font-size: 12px; text-align: center;">
                            This is an automated confirmation from RoadAssist Service System.
                        </p>
                    </div>
                `
            };
            await transporter.sendMail(customerMailOptions);
        }

        res.status(201).send({ message: 'Service request submitted successfully', mechanic: availableMechanic.Name });
    } catch (err) {
        console.error('Error submitting service request:', err);
        res.status(500).send({ message: `Error submitting service request: ${err.message}` });
    }
});

app.put('/service-request/approve/:id', jwtMiddleware, async (req, res) => {
    const requestId = req.params.id;

    try {
        const serviceRequest = await ServiceRequest.findById(requestId);
        if (!serviceRequest) {
            return res.status(404).send({ message: 'Service request not found' });
        }

        serviceRequest.status = 'Approved';
        await serviceRequest.save();

        const user = await users.findById(serviceRequest.userId); 
        if (!user) {
            return res.status(404).send({ message: 'User not found' });
        }

        const mechanic = await Mechanic.findById(serviceRequest.mechanicId); 
        if (!mechanic) {
            return res.status(404).send({ message: 'Mechanic not found' });
        }

        // Sending approval email to the user
        const userMailOptions = {
            from: process.env.EMAIL_USER,
            to: user.email,
            subject: 'Service Request Approved - RoadAssist',
            html: `
                <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                    <h2 style="color: #28a745; text-align: center;">Service Request Approved</h2>
                    <div style="background-color: #f9f9f9; padding: 20px; border-radius: 8px;">
                        <p><strong>Customer Name:</strong> ${serviceRequest.customerName}</p>
                        <p><strong>Service Type:</strong> ${serviceRequest.serviceType}</p>
                        <p><strong>Location:</strong> ${serviceRequest.location}</p>
                        <p><strong>Approved Mechanic:</strong> ${mechanic.Name}</p>
                        <p><strong>Mechanic Contact:</strong> ${mechanic.mobile}</p>
                        <p><strong>Approval Time:</strong> ${new Date().toLocaleString()}</p>
                    </div>
                    <p style="margin-top: 20px; color: #666;">
                        Your service request has been approved by mechanic ${mechanic.Name}. 
                        The mechanic will contact you shortly to schedule the service.
                    </p>
                    <hr style="margin: 30px 0;">
                    <p style="color: #999; font-size: 12px; text-align: center;">
                        This is an automated notification from RoadAssist Service System.
                    </p>
                </div>
            `
        };

        await transporter.sendMail(userMailOptions);

        res.status(200).send({ message: 'Service request approved successfully', serviceRequest });

    } catch (error) {
        console.error('Error approving service request:', error);
        res.status(500).send({ message: `Error approving service request: ${error.message}` });
    }
});

app.put('/service-request/reject/:id', jwtMiddleware, async (req, res) => {
    const requestId = req.params.id;

    try {
        // Find the service request by ID
        const serviceRequest = await ServiceRequest.findById(requestId);
        if (!serviceRequest) {
            return res.status(404).send({ message: 'Service request not found' });
        }

        serviceRequest.status = 'Rejected';
        await serviceRequest.save();

        const user = await users.findById(serviceRequest.userId); 
        if (!user) {
            return res.status(404).send({ message: 'User not found' });
        }

        const mechanic = await Mechanic.findById(serviceRequest.mechanicId);
        if (!mechanic) {
            return res.status(404).send({ message: 'Mechanic not found' });
        }

        const userMailOptions = {
            from: process.env.EMAIL_USER,
            to: user.email,
            subject: 'Service Request Status - RoadAssist',
            html: `
                <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                    <h2 style="color: #dc3545; text-align: center;">Service Request Update</h2>
                    <div style="background-color: #f9f9f9; padding: 20px; border-radius: 8px;">
                        <p><strong>Customer Name:</strong> ${serviceRequest.customerName}</p>
                        <p><strong>Service Type:</strong> ${serviceRequest.serviceType}</p>
                        <p><strong>Location:</strong> ${serviceRequest.location}</p>
                        <p><strong>Status:</strong> <span style="color: #dc3545;">Rejected</span></p>
                        <p><strong>Update Time:</strong> ${new Date().toLocaleString()}</p>
                    </div>
                    <p style="margin-top: 20px; color: #666;">
                        We're sorry to inform you that your service request has been rejected. 
                        This could be due to unavailability or other constraints. 
                        Please try submitting another request or contact our support.
                    </p>
                    <hr style="margin: 30px 0;">
                    <p style="color: #999; font-size: 12px; text-align: center;">
                        This is an automated notification from RoadAssist Service System.
                    </p>
                </div>
            `
        };

        await transporter.sendMail(userMailOptions);
        res.status(200).send({ message: 'Service request rejected successfully', serviceRequest });

    } catch (error) {
        console.error('Error rejecting service request:', error);
        res.status(500).send({ message: `Error rejecting service request: ${error.message}` });
    }
});

app.get('/service-requests/user/:userId', async (req, res) => {
    const userId = req.params.userId;

    try {
        const serviceRequests = await ServiceRequest.find({ userId: userId });

        if (!serviceRequests) {
            return res.status(404).json({ message: 'No service requests found for this user' });
        }

        res.status(200).json(serviceRequests);
    } catch (error) {
        console.error('Error retrieving service requests:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

app.get('/user/:mechanicId', async (req, res) => {
    try {
        const mechanicId = req.params.mechanicId;

        const requests = await ServiceRequest.find({ mechanicId: mechanicId, status:'Pending'});

        if (requests.length === 0) {
            return res.status(404).json({ message: 'No new service requests found for this mechanic.' });
        }

        res.status(200).json({ requests });
    } catch (error) {
        console.error('Error retrieving service requests:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Login
app.post('/login', async (req, res) => {
    const { username, password, userType } = req.body;

    try {
        const Model = userType === 'Mechanic' ? Mechanic : users;
        const user = await Model.findOne({ username });
        if (!user) {
            return res.status(404).send({ message: 'User not found!' });
        }

        const isPasswordValid = await bcrypt.compare(password, user.password);
        if (!isPasswordValid) {
            return res.status(401).send({ message: 'Wrong password!' });
        }

        const token = jwt.sign({ id: user._id, userType: user.userType }, process.env.JWT_SECRET || 'MYKEY', { expiresIn: '1h' });
        res.send({ message: 'Login successful', token, userId: user._id });
    } catch (err) {
        console.error('Error during login:', err);
        res.status(500).send({ message: 'Server error' });
    }
});

// Registration
app.post('/register', async (req, res) => {
    const { Name, username, mobile, email, password, userType, latitude, longitude } = req.body;

    try {
        if (!Name || !username || !mobile || !email || !password || !userType) {
            return res.status(400).json({ success: false, message: 'All fields are required' });
        }

        if (userType === 'Mechanic' && (!latitude || !longitude)) {
            return res.status(400).json({ success: false, message: 'Mechanics must provide location data' });
        }
        const existingUser = await (userType === 'Mechanic' ? Mechanic : users).findOne({ $or: [{ email }, { username }] });

        if (existingUser) {
            return res.status(400).json({ success: false, message: 'Email or Username already exists' });
        }

        const hashedPassword = await bcrypt.hash(password, 10);

        const newUser = userType === 'Mechanic'
            ? new Mechanic({ Name, username, mobile, email, password: hashedPassword, latitude, longitude })
            : new users({ Name, username, mobile, email, password: hashedPassword });

        await newUser.save();

        // Send welcome email
        const welcomeMailOptions = {
            from: process.env.EMAIL_USER,
            to: email,
            subject: `Welcome to RoadAssist - ${userType} Registration`,
            html: `
                <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                    <h2 style="color: #333; text-align: center;">Welcome to RoadAssist!</h2>
                    <div style="background-color: #f9f9f9; padding: 20px; border-radius: 8px;">
                        <p><strong>Name:</strong> ${Name}</p>
                        <p><strong>Username:</strong> ${username}</p>
                        <p><strong>Email:</strong> ${email}</p>
                        <p><strong>Mobile:</strong> ${mobile}</p>
                        <p><strong>Account Type:</strong> ${userType}</p>
                        <p><strong>Registration Date:</strong> ${new Date().toLocaleDateString()}</p>
                    </div>
                    <p style="margin-top: 20px; color: #666;">
                        Thank you for registering with RoadAssist. Your ${userType.toLowerCase()} account has been successfully created.
                        ${userType === 'Mechanic' ? 'You can now update your availability status to start receiving service requests.' : 'You can now request automotive services from our network of mechanics.'}
                    </p>
                    <hr style="margin: 30px 0;">
                    <p style="color: #999; font-size: 12px; text-align: center;">
                        This is an automated welcome email from RoadAssist Service System.
                    </p>
                </div>
            `
        };

        await transporter.sendMail(welcomeMailOptions);

        res.status(201).json({ success: true, message: `${userType} registered successfully` });
    } catch (error) {
        console.error('Registration Error:', error);
        res.status(500).json({ success: false, message: 'Server error during registration', error: error.message });
    }
});

// to update the detail of the user and mechanic 
app.put('/user/update/:id', jwtMiddleware, async (req, res) => {
    const userId = req.params.id;
    const { name, username, phoneNumber, email } = req.body;

    try {
        const user = await users.findById(userId);
        if (!user) {
            return res.status(404).send({ message: 'User not found' });
        }
        user.Name = name;
        user.username = username;
        user.mobile = phoneNumber;
        user.email = email;
        await user.save();

        // Send profile update notification email
        const updateMailOptions = {
            from: process.env.EMAIL_USER,
            to: email,
            subject: 'Profile Updated - RoadAssist',
            html: `
                <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                    <h2 style="color: #333; text-align: center;">Profile Updated Successfully</h2>
                    <div style="background-color: #f9f9f9; padding: 20px; border-radius: 8px;">
                        <p><strong>Name:</strong> ${name}</p>
                        <p><strong>Username:</strong> ${username}</p>
                        <p><strong>Email:</strong> ${email}</p>
                        <p><strong>Mobile:</strong> ${phoneNumber}</p>
                        <p><strong>Update Time:</strong> ${new Date().toLocaleString()}</p>
                    </div>
                    <p style="margin-top: 20px; color: #666;">
                        Your RoadAssist profile has been successfully updated. If you didn't make this change, please contact our support immediately.
                    </p>
                    <hr style="margin: 30px 0;">
                    <p style="color: #999; font-size: 12px; text-align: center;">
                        This is an automated notification from RoadAssist Service System.
                    </p>
                </div>
            `
        };

        await transporter.sendMail(updateMailOptions);

        res.status(200).send({ message: 'User details updated successfully', user });
    } catch (error) {
        console.error('Error updating user details:', error);
        res.status(500).send({ message: `Error updating user details: ${error.message}` });
    }
});

app.put('/mechanic/update/:id', jwtMiddleware, async (req, res) => {
    const mechanicId = req.params.id; 

    const { name, username, phoneNumber, email, location, latitude, longitude } = req.body;

    try {
        const mechanic = await Mechanic.findById(mechanicId);
        if (!mechanic) {
            return res.status(404).send({ message: 'Mechanic not found' });
        }

        mechanic.Name = name || mechanic.Name;
        mechanic.username = username || mechanic.username;
        mechanic.mobile = phoneNumber || mechanic.mobile;
        mechanic.email = email || mechanic.email;
        mechanic.latitude = latitude || mechanic.latitude;
        mechanic.longitude = longitude || mechanic.longitude;

        await mechanic.save();

        // Send profile update notification email
        const updateMailOptions = {
            from: process.env.EMAIL_USER,
            to: email,
            subject: 'Profile Updated - RoadAssist',
            html: `
                <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                    <h2 style="color: #333; text-align: center;">Profile Updated Successfully</h2>
                    <div style="background-color: #f9f9f9; padding: 20px; border-radius: 8px;">
                        <p><strong>Name:</strong> ${name}</p>
                        <p><strong>Username:</strong> ${username}</p>
                        <p><strong>Email:</strong> ${email}</p>
                        <p><strong>Mobile:</strong> ${phoneNumber}</p>
                        <p><strong>Update Time:</strong> ${new Date().toLocaleString()}</p>
                    </div>
                    <p style="margin-top: 20px; color: #666;">
                        Your RoadAssist mechanic profile has been successfully updated. If you didn't make this change, please contact our support immediately.
                    </p>
                    <hr style="margin: 30px 0;">
                    <p style="color: #999; font-size: 12px; text-align: center;">
                        This is an automated notification from RoadAssist Service System.
                    </p>
                </div>
            `
        };

        await transporter.sendMail(updateMailOptions);

        res.status(200).send({ message: 'Mechanic details updated successfully', mechanic });
    } catch (error) {
        if (error.code === 11000) {
            // Handling duplicate key error for unique fields
            res.status(400).send({ message: 'Username or Email already exists' });
        } else {
            console.error('Error updating mechanic details:', error.stack);
            res.status(500).send({ message: `Error updating mechanic details: ${error.message}` });
        }
    }
});

app.post('/forgot-password', async (req, res) => {
    const { email } = req.body;

    try {
        const user = await users.findOne({ email });
        if (!user) {
            const mechanic = await Mechanic.findOne({ email });
            if (!mechanic) {
                return res.status(404).send({ message: 'User with this email does not exist.' });
            }
            user = mechanic;
        }

        const token = crypto.randomBytes(32).toString('hex');

        // Save the reset token to the user
        user.resetToken = token;
        user.resetTokenExpiration = Date.now() + 3600000; // 1 hour
        await user.save();

        const mailOptions = {
            from: process.env.EMAIL_USER,
            to: email,
            subject: 'Password Reset Request - RoadAssist',
            html: `
                <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                    <h2 style="color: #333; text-align: center;">Password Reset Request</h2>
                    <div style="background-color: #f9f9f9; padding: 20px; border-radius: 8px;">
                        <p>You requested a password reset for your RoadAssist account.</p>
                        <p>Click the button below to reset your password:</p>
                        <div style="text-align: center; margin: 20px 0;">
                            <a href="http://localhost:3000/reset-password/${token}" 
                               style="background-color: #007bff; color: white; padding: 12px 24px; text-decoration: none; border-radius: 4px; display: inline-block;">
                                Reset Password
                            </a>
                        </div>
                        <p><strong>Note:</strong> This link will expire in 1 hour.</p>
                        <p>If you didn't request this reset, please ignore this email.</p>
                    </div>
                    <hr style="margin: 30px 0;">
                    <p style="color: #999; font-size: 12px; text-align: center;">
                        This is an automated password reset request from RoadAssist Service System.
                    </p>
                </div>
            `
        };

        await transporter.sendMail(mailOptions);
        res.send({ message: 'Password reset link sent to your email address' });
    } catch (error) {
        console.error('Error sending email:', error);
        res.status(500).send({ message: 'Error sending email' });
    }
});

app.post('/reset-password', async (req, res) => {
    const { token, newPassword } = req.body;

    if (!token || !newPassword) {
        return res.status(400).send({ message: 'Token and new password are required' });
    }

    try {
        let user = await users.findOne({
            resetToken: token,
            resetTokenExpiration: { $gt: Date.now() }
        });

        if (!user) {
            user = await Mechanic.findOne({
                resetToken: token,
                resetTokenExpiration: { $gt: Date.now() }
            });
        }

        if (!user) {
            return res.status(400).send({ message: 'Password reset token is invalid or has expired' });
        }

        // Hashing the new password
        const hashedPassword = await bcrypt.hash(newPassword, 10);

        user.password = hashedPassword;
        user.resetToken = undefined;
        user.resetTokenExpiration = undefined;

        await user.save();

        // Send password reset confirmation email
        const confirmationMailOptions = {
            from: process.env.EMAIL_USER,
            to: user.email,
            subject: 'Password Reset Successful - RoadAssist',
            html: `
                <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                    <h2 style="color: #28a745; text-align: center;">Password Reset Successful</h2>
                    <div style="background-color: #f9f9f9; padding: 20px; border-radius: 8px;">
                        <p>Your RoadAssist account password has been successfully reset.</p>
                        <p><strong>Reset Time:</strong> ${new Date().toLocaleString()}</p>
                    </div>
                    <p style="margin-top: 20px; color: #666;">
                        If you didn't perform this action, please contact our support immediately.
                    </p>
                    <hr style="margin: 30px 0;">
                    <p style="color: #999; font-size: 12px; text-align: center;">
                        This is an automated confirmation from RoadAssist Service System.
                    </p>
                </div>
            `
        };

        await transporter.sendMail(confirmationMailOptions);

        res.status(200).send({ message: 'Password has been reset successfully' });
    } catch (err) {
        console.error('Error in reset password route:', err);
        res.status(500).send({ message: 'Server error' });
    }
});

// Fetching mechanic's status
app.get('/mechanic/status', jwtMiddleware, (req, res) => {
    const mechanicId = req.user.id;

    Mechanic.findById(mechanicId)
        .then((mechanic) => {
            if (!mechanic) {
                return res.status(404).send({ message: 'Mechanic not found' });
            }
            res.send({ isAvailable: mechanic.isAvailable });
        })
        .catch((err) => res.status(500).send({ message: 'Server error' }));
});

// Updating mechanic's status
app.put('/mechanic/update-status', jwtMiddleware, (req, res) => {
    const mechanicId = req.user.id;
    const { isAvailable } = req.body; // Ensure `isAvailable` is sent in the request body

    // Check if the field `isAvailable` is present
    if (typeof isAvailable === 'undefined') {
        return res.status(400).send({ message: 'isAvailable is required' });
    }

    Mechanic.findByIdAndUpdate(mechanicId, { isAvailable }, { new: true })
        .then((mechanic) => {
            if (!mechanic) {
                return res.status(404).send({ message: 'Mechanic not found' });
            }
            res.send({ message: 'Status updated successfully', isAvailable: mechanic.isAvailable });
        })
        .catch((err) => res.status(500).send({ message: 'Server error' }));
});

// get user data
app.get('/user-info', jwtMiddleware, (req, res) => {
    const userId = req.user.id;

    users.findById(userId)
        .then((user) => {
            if (!user) {
                return res.status(404).send({ message: 'User not found' });
            }

            const userData = {
                _id: user._id,
                name: user.Name,
                username: user.username,
                phoneNumber: user.mobile,
                email: user.email,
            };

            res.send(userData);
        })
        .catch((err) => res.status(500).send({ message: 'Server error' }));
});

app.get('/mechanic/requests', jwtMiddleware, async (req, res) => {
    try {
        const mechanicId = req.mechanic.id;

        // Fetch mechanic's availability status
        const mechanic = await Mechanic.findById(mechanicId);

        if (!mechanic || !mechanic.isAvailable) {
            return res.status(403).json({ message: 'Mechanic is not available to receive requests' });
        }

        // Retrieve service requests for the available mechanic
        const serviceRequests = await ServiceRequest.find({ mechanicId })
            .populate('customerId')  // Populate customer details
            .sort({ createdAt: -1 });

        res.status(200).json({ requests: serviceRequests });

    } catch (err) {
        console.error('Error fetching service requests:', err);
        res.status(500).json({ error: 'Internal server error' });
    }
});

app.get('/service-requests/user', jwtMiddleware, async (req, res) => {
    const userId = req.user.id;

    try {
        const serviceRequests = await ServiceRequest.find({ userId: userId });

        if (!serviceRequests.length) {
            return res.status(404).send({ message: 'No service requests found for this user.' });
        }

        res.status(200).send(serviceRequests);
    } catch (err) {
        console.error('Error fetching service requests:', err);
        res.status(500).send({ message: `Error fetching service requests: ${err.message}` });
    }
});

app.get('/mechanic/details', jwtMiddleware, async (req, res) => {
    try {
        const mechanic = await Mechanic.findById(req.user.id);
        if (!mechanic) {
            return res.status(404).send({ message: 'Mechanic not found' });
        }
        res.send({
            name: mechanic.Name,
            PhoneNumber: mechanic.mobile,
            UserName: mechanic.username,
            mechanicId: mechanic.id,
            Email: mechanic.email,
            isAvailable: mechanic.isAvailable
        });
    } catch (err) {
        res.status(500).send({ message: 'Server error' });
    }
});

app.delete('/delete-profile/:id', async (req, res) => {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ message: 'Invalid user ID' });
    }

    try {
        const user = await users.findById(id);
        if (user) {
            // Send account deletion notification email
            const deletionMailOptions = {
                from: process.env.EMAIL_USER,
                to: user.email,
                subject: 'Account Deletion Confirmation - RoadAssist',
                html: `
                    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                        <h2 style="color: #333; text-align: center;">Account Deleted</h2>
                        <div style="background-color: #f9f9f9; padding: 20px; border-radius: 8px;">
                            <p>Your RoadAssist account has been successfully deleted.</p>
                            <p><strong>Deletion Time:</strong> ${new Date().toLocaleString()}</p>
                        </div>
                        <p style="margin-top: 20px; color: #666;">
                            We're sorry to see you go. If this was a mistake or you'd like to reactivate your account, 
                            please contact our support team within 30 days.
                        </p>
                        <hr style="margin: 30px 0;">
                        <p style="color: #999; font-size: 12px; text-align: center;">
                            This is an automated notification from RoadAssist Service System.
                        </p>
                    </div>
                `
            };

            await transporter.sendMail(deletionMailOptions);
            await users.findByIdAndDelete(id);
            return res.json({ message: 'User profile deleted successfully' });
        }
        
        const mechanic = await Mechanic.findById(id);
        if (mechanic) {
            // Send account deletion notification email
            const deletionMailOptions = {
                from: process.env.EMAIL_USER,
                to: mechanic.email,
                subject: 'Account Deletion Confirmation - RoadAssist',
                html: `
                    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                        <h2 style="color: #333; text-align: center;">Account Deleted</h2>
                        <div style="background-color: #f9f9f9; padding: 20px; border-radius: 8px;">
                            <p>Your RoadAssist mechanic account has been successfully deleted.</p>
                            <p><strong>Deletion Time:</strong> ${new Date().toLocaleString()}</p>
                        </div>
                        <p style="margin-top: 20px; color: #666;">
                            We're sorry to see you go. If this was a mistake or you'd like to reactivate your account, 
                            please contact our support team within 30 days.
                        </p>
                        <hr style="margin: 30px 0;">
                        <p style="color: #999; font-size: 12px; text-align: center;">
                            This is an automated notification from RoadAssist Service System.
                        </p>
                    </div>
                `
            };

            await transporter.sendMail(deletionMailOptions);
            await Mechanic.findByIdAndDelete(id);
            return res.json({ message: 'Mechanic profile deleted successfully' });
        }
        
        return res.status(404).json({ message: 'Profile not found' });
    } catch (error) {
        console.error('Error deleting profile:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

app.listen(port, () => {
    console.log(`Server is running on port ${port}`);
});
